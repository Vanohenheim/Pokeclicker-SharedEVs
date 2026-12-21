// ==UserScript==
// @name         Pokeclicker - Shared EVs Rework
// @namespace    Pokeclicker.CustomScripts
// @version      5.1.0
// @description  Shared EVs - compact English panel with reactive auto-updates
// @match        https://www.pokeclicker.com/*
// @grant        none
// @sandbox      raw
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    const CONFIG = {
        STORAGE_KEY: 'pokeclicker_shared_evs_v5',
        CONTAINER_ID: 'customScriptsContainer',
        BODY_ID: 'customScriptsBody',
        PANEL_ID: 'sharedEVsDisplay',
        FALLBACK_INTERVAL: 2000
    };

    if (window.__sharedEVsV5Initialized) return;

    let enabled = true;
    let initialized = false;

    let totalEffortPoints;
    let enabledObservable;

    let partySubscription = null;

    // Cache of last rendered values, so we only touch
    // the DOM when something actually changed.
    const lastRendered = {};
    const observedPokemon = new WeakSet();
    const patchedPokemon = new WeakSet();

    // -----------------------------------------------
    // SETTINGS
    // -----------------------------------------------

    function loadSettings() {
        try {
            const saved = localStorage.getItem(CONFIG.STORAGE_KEY);
            if (saved !== null) {
                enabled = JSON.parse(saved).enabled !== false;
            }
        } catch (error) {
            console.error('[Shared EVs] Settings:', error);
        }
    }

    function saveSettings() {
        localStorage.setItem(
            CONFIG.STORAGE_KEY,
            JSON.stringify({ enabled })
        );
    }

    // -----------------------------------------------
    // GAME DATA
    // -----------------------------------------------

    // caughtPokemon can be a plain array or a Knockout
    // observableArray depending on the game state, so unwrap it.
    function getPokemonList() {
        const list = App.game.party.caughtPokemon;
        return ko.isObservable(list) ? list() : (list || []);
    }

    function getTotalEP() {
        return getPokemonList().reduce(
            (sum, pokemon) => sum + Number(pokemon.effortPoints || 0),
            0
        );
    }

    function isResistant(pokemon) {
        return pokemon.pokerus >= GameConstants.Pokerus.Resistant;
    }

    function computeStats() {
        const party = getPokemonList();

        const resistant = party.filter(pokemon => {
            try {
                return isResistant(pokemon);
            } catch (error) {
                return false;
            }
        });
        const resistantCount = resistant.length;

        const sharedEVs =
            getTotalEP() / GameConstants.EP_EV_RATIO;

        const individualAverage = resistantCount
            ? resistant.reduce(
                (sum, p) => {
                    try {
                        return sum + Number(p._effortPoints());
                    } catch (error) {
                        return sum;
                    }
                },
                0
            ) / resistantCount / GameConstants.EP_EV_RATIO
            : 0;

        return {
            shared: Math.floor(sharedEVs),
            multiplier: individualAverage > 0
                ? sharedEVs / individualAverage
                : 0,
            resistant: resistantCount,
            nonResistant: party.length - resistantCount,
            total: party.length
        };
    }

    // -----------------------------------------------
    // SCRIPTS CONTAINER
    // -----------------------------------------------

    function createScriptsContainer() {
        let container = document.getElementById(CONFIG.CONTAINER_ID);
        if (container) return container;

        const leftColumn = document.getElementById('left-column');
        if (!leftColumn) return null;

        container = document.createElement('div');
        container.id = CONFIG.CONTAINER_ID;
        container.className = 'card sortable border-secondary mb-3';

        container.innerHTML = `
            <div class="card-header p-0"
                 data-toggle="collapse"
                 href="#${CONFIG.BODY_ID}"
                 style="cursor:pointer;">
                <span>Scripts</span>
            </div>
            <div id="${CONFIG.BODY_ID}" class="card-body p-0 show"></div>
        `;

        leftColumn.appendChild(container);
        console.log('[Shared EVs] Scripts container created');
        return container;
    }

    // -----------------------------------------------
    // COMPACT PANEL
    // -----------------------------------------------

    function createInterface() {
        if (document.getElementById(CONFIG.PANEL_ID)) return;

        const body = document.getElementById(CONFIG.BODY_ID);
        if (!body) throw new Error('Scripts container body not found');

        const panel = document.createElement('div');
        panel.id = CONFIG.PANEL_ID;

        panel.innerHTML = `
            <style>
                #sharedEVsDisplay .sev-row {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    padding: 0 8px;
                    font-family: inherit;
                    line-height: 1.6;
                }
                #sharedEVsDisplay .sev-row small { opacity: 0.75; }
                #sharedEVsDisplay .sev-divider {
                    border-top: 1px solid rgba(255,255,255,0.15);
                    margin: 2px 8px;
                }
                #sharedEVsDisplay .sev-toggle {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    padding: 1px 8px 4px 8px;
                }
                #sharedEVsDisplay .sev-dot {
                    width: 8px; height: 8px;
                    border-radius: 50%;
                    display: inline-block;
                    margin-right: 5px;
                    background: #6c757d;
                }
                #sharedEVsDisplay .sev-dot.on  { background: #28a745; }
                #sharedEVsDisplay .sev-dot.off { background: #dc3545; }
            </style>

            <div class="card-header p-0 border-top"
                 data-toggle="collapse"
                 href="#sharedEVsInner"
                 style="cursor:pointer;">
                <div class="sev-toggle" style="padding: 4px 8px;">
                    <span style="font-family: inherit;">
                        <span id="shared-evs-v5-dot" class="sev-dot"></span>Shared EVs
                    </span>
                    <small id="shared-evs-v5-header" style="opacity:0.8;"></small>
                </div>
            </div>

            <div id="sharedEVsInner" class="collapse show">
                <div class="sev-row">
                    <small>Shared EVs</small>
                    <strong id="shared-evs-v5-total">0</strong>
                </div>
                <div class="sev-row">
                    <small>Multiplier</small>
                    <strong id="shared-evs-v5-multiplier" class="text-success">0×</strong>
                </div>
                <div class="sev-divider"></div>
                <div class="sev-row">
                    <small>Resistant</small>
                    <span id="shared-evs-v5-count">0</span>
                </div>
                <div class="sev-row">
                    <small>Non-resistant</small>
                    <span id="shared-evs-v5-noncount">0</span>
                </div>
                <div class="sev-row">
                    <small>Total Pokémon</small>
                    <span id="shared-evs-v5-party">0</span>
                </div>
                <div class="sev-toggle">
                    <small>Sharing</small>
                    <button id="shared-evs-v5-toggle"
                            class="btn btn-sm btn-success py-0"
                            style="font-family: inherit;">
                        ON
                    </button>
                </div>
            </div>
        `;

        body.appendChild(panel);

        document
            .getElementById('shared-evs-v5-toggle')
            .addEventListener('click', toggleSharing);

        refreshInterface();
    }

    // -----------------------------------------------
    // INTERFACE UPDATE (diffed, minimal DOM writes)
    // -----------------------------------------------

    function setText(id, value) {
        if (lastRendered[id] === value) return;
        lastRendered[id] = value;
        const element = document.getElementById(id);
        if (element) element.textContent = value;
    }

    function refreshInterface() {
        if (!App.game?.party?.caughtPokemon) return;

        // If the game re-rendered the left column, the panel
        // may have been wiped: rebuild it so values show again.
        if (!document.getElementById(CONFIG.PANEL_ID)) {
            createScriptsContainer();
            createInterface();
        }

        let stats;
        try {
            stats = computeStats();
        } catch (error) {
            return;
        }

        setText('shared-evs-v5-total',
            stats.shared.toLocaleString('en-US'));

        setText('shared-evs-v5-multiplier',
            stats.multiplier.toFixed(2) + '×');

        setText('shared-evs-v5-count',
            stats.resistant.toLocaleString('en-US'));

        setText('shared-evs-v5-noncount',
            stats.nonResistant.toLocaleString('en-US'));

        setText('shared-evs-v5-party',
            stats.total.toLocaleString('en-US'));

        // Header summary: shared EVs + multiplier at a glance
        setText('shared-evs-v5-header',
            stats.shared.toLocaleString('en-US') + ' (' +
            stats.multiplier.toFixed(2) + '×)');

        const dot = document.getElementById('shared-evs-v5-dot');
        if (dot) {
            dot.className = 'sev-dot ' + (enabled ? 'on' : 'off');
        }

        const button = document.getElementById('shared-evs-v5-toggle');
        if (button) {
            setText('shared-evs-v5-toggle-text',
                enabled ? 'ON' : 'OFF');
            if (button.textContent !== (enabled ? 'ON' : 'OFF')) {
                button.textContent = enabled ? 'ON' : 'OFF';
            }
            button.classList.toggle('btn-success', enabled);
            button.classList.toggle('btn-danger', !enabled);
        }
    }

    // -----------------------------------------------
    // EV TOTAL TRACKING
    // -----------------------------------------------

    function refreshTotal() {
        if (!totalEffortPoints) return;
        totalEffortPoints(getTotalEP());
        refreshInterface();
    }

    function observePokemon() {
        const party = getPokemonList();

        for (const pokemon of party) {
            if (!observedPokemon.has(pokemon)) {
                const observable = pokemon._effortPoints;
                if (
                    typeof observable === 'function' &&
                    typeof observable.subscribe === 'function'
                ) {
                    observable.subscribe(refreshTotal);
                    observedPokemon.add(pokemon);
                }
            }

            if (!patchedPokemon.has(pokemon)) {
                patchPokemonComputed(pokemon);
                patchedPokemon.add(pokemon);
            }
        }

        refreshTotal();
    }

    function subscribeToParty() {
        // React to caught/released pokemon without polling.
        const list = App.game.party.caughtPokemon;
        if (ko.isObservable(list) && !partySubscription) {
            partySubscription = list.subscribe(() => {
                observePokemon();
                refreshInterface();
            });
        }
    }

    // -----------------------------------------------
    // POKEMON EV COMPUTED
    // -----------------------------------------------

    function patchPokemonComputed(pokemon) {
        const oldEVs = pokemon.evs;

        pokemon.evs = ko.pureComputed(() => {
            return Math.floor(pokemon.calculateEVs());
        });

        const newValue = pokemon.evs();

        if (oldEVs && typeof oldEVs.notifySubscribers === 'function') {
            oldEVs.notifySubscribers(newValue);
        }

        if (typeof pokemon.calculateEVAttackBonus === 'function') {
            pokemon.calculateEVAttackBonus();
        }

        if (typeof pokemon._attack === 'function') {
            pokemon._attack();
        }
    }

    // -----------------------------------------------
    // SHARED EV CALCULATION
    // -----------------------------------------------

    function patchCalculateEVs() {
        const prototype = PartyPokemon.prototype;

        if (prototype.__sharedEVsV5Patched) {
            throw new Error('Shared EVs patch already detected');
        }

        const originalCalculateEVs = prototype.calculateEVs;

        prototype.calculateEVs = function () {
            const slowEVs =
                App.game.challenges.list.slowEVs.active.peek();
            const power = slowEVs
                ? GameConstants.EP_CHALLENGE_MODIFIER
                : 1;

            if (!enabledObservable()) {
                return originalCalculateEVs.call(this);
            }

            const ep = isResistant(this)
                ? totalEffortPoints()
                : this._effortPoints();

            return ep / GameConstants.EP_EV_RATIO / power;
        };

        Object.defineProperty(prototype, '__sharedEVsV5Patched', {
            value: true
        });
    }

    // -----------------------------------------------
    // ON / OFF
    // -----------------------------------------------

    function toggleSharing() {
        enabled = !enabled;
        enabledObservable(enabled);
        saveSettings();

        getPokemonList().forEach(pokemon => {
            pokemon.evs();
            pokemon.calculateEVAttackBonus();
            pokemon._attack();
        });

        refreshInterface();
        console.log('[Shared EVs] Sharing:', enabled ? 'ON' : 'OFF');
    }

    // -----------------------------------------------
    // INITIALIZATION
    // -----------------------------------------------

    function initialize() {
        if (initialized) return;

        if (
            typeof App === 'undefined' ||
            !App.game?.party ||
            typeof PartyPokemon === 'undefined' ||
            typeof ko === 'undefined' ||
            typeof GameConstants === 'undefined'
        ) {
            return;
        }

        loadSettings();

        totalEffortPoints = ko.observable(0);
        enabledObservable = ko.observable(enabled);

        patchCalculateEVs();
        observePokemon();
        subscribeToParty();
        createInterface();

        initialized = true;
        window.__sharedEVsV5Initialized = true;

        console.log('[Shared EVs] Version 5.0 initialized!', {
            pokemon: getPokemonList().length,
            enabled
        });
    }

    // -----------------------------------------------
    // LOADER
    // -----------------------------------------------

    const loader = window.setInterval(() => {
        try {
            createScriptsContainer();
            initialize();

            if (initialized) {
                window.clearInterval(loader);

                // Lightweight fallback: only re-checks the party
                // and re-renders if a value changed (diffed writes).
                window.setInterval(() => {
                    try {
                        observePokemon();
                        refreshInterface();
                    } catch (error) {
                        console.error('[Shared EVs] Update error:', error);
                    }
                }, CONFIG.FALLBACK_INTERVAL);
            }
        } catch (error) {
            console.error('[Shared EVs] Initialization error:', error);
        }
    }, 500);

})();
