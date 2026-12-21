// ==UserScript==
// @name         Pokeclicker - Shared EVs Rework
// @namespace    Pokeclicker.CustomScripts
// @version      5.3.1
// @description  Shared EVs - minimal party panel with reactive auto-updates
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
        FALLBACK_INTERVAL: 2000,
        LOADER_INTERVAL: 500,
        LOADER_MAX_RETRIES: 240
    };

    if (window.__sharedEVsV5Initialized) return;

    let enabled = true;
    let initialized = false;
    let loaderRetries = 0;

    let totalEffortPoints;
    let enabledObservable;

    let partySubscription = null;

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

    // caughtPokemon, _effortPoints or pokerus can be plain
    // values or Knockout observables depending on game state.
    function unwrap(value) {
        return ko.isObservable(value) ? value() : value;
    }

    function getPokemonList() {
        return unwrap(App.game.party.caughtPokemon) || [];
    }

    function getEP(pokemon) {
        const raw = pokemon._effortPoints != null
            ? pokemon._effortPoints
            : pokemon.effortPoints;
        return Number(unwrap(raw)) || 0;
    }

    function isResistant(pokemon) {
        return Number(unwrap(pokemon.pokerus)) >= GameConstants.Pokerus.Resistant;
    }

    function getTotalEP() {
        return getPokemonList().reduce(
            (sum, pokemon) => sum + getEP(pokemon),
            0
        );
    }

    function computeStats() {
        const party = getPokemonList();
        let totalEP = 0;
        let resistantEP = 0;
        let resistantCount = 0;

        for (const pokemon of party) {
            const ep = getEP(pokemon);
            totalEP += ep;
            if (isResistant(pokemon)) {
                resistantCount++;
                resistantEP += ep;
            }
        }

        const sharedEVs = totalEP / GameConstants.EP_EV_RATIO;
        const individualAverage = resistantCount
            ? resistantEP / resistantCount / GameConstants.EP_EV_RATIO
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
        return container;
    }

    // -----------------------------------------------
    // COMPACT PANEL
    // -----------------------------------------------

    function createInterface() {
        if (document.getElementById(CONFIG.PANEL_ID)) return;

        const body = document.getElementById(CONFIG.BODY_ID);
        if (!body) return;

        const panel = document.createElement('div');
        panel.id = CONFIG.PANEL_ID;

        panel.innerHTML = `
            <style>
                #sharedEVsDisplay {
                    padding: 4px 8px 8px;
                    font-family: inherit;
                }
                #sharedEVsDisplay .sev-header {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px;
                    width: 100%;
                    padding: 4px 0;
                    border: 0;
                    background: transparent;
                    color: inherit;
                    font: inherit;
                    text-align: left;
                    cursor: pointer;
                }
                #sharedEVsDisplay .sev-title {
                    display: flex;
                    align-items: center;
                    gap: 6px;
                    font-weight: 600;
                }
                #sharedEVsDisplay .sev-dot {
                    width: 7px;
                    height: 7px;
                    border-radius: 50%;
                    background: #6c757d;
                }
                #sharedEVsDisplay .sev-dot.on { background: #28a745; }
                #sharedEVsDisplay .sev-dot.off { background: #dc3545; }
                #sharedEVsDisplay .sev-header-summary {
                    opacity: 0.75;
                    font-size: 11px;
                }
                #sharedEVsDisplay .sev-body { padding-top: 4px; }
                #sharedEVsDisplay .sev-row {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px;
                    padding: 2px 0;
                    line-height: 1.5;
                }
                #sharedEVsDisplay .sev-row small { opacity: 0.75; }
                #sharedEVsDisplay .sev-toggle {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    padding-top: 6px;
                }
                #sharedEVsDisplay .sev-switch { min-width: 48px; }
            </style>

            <button class="sev-header" type="button" data-toggle="collapse"
                    data-target="#sharedEVsInner" aria-controls="sharedEVsInner"
                    aria-expanded="true">
                <span class="sev-title">
                    <span id="shared-evs-v5-dot" class="sev-dot on"></span>
                    Shared EVs
                </span>
                <small id="shared-evs-v5-header" class="sev-header-summary">0 (0.00×)</small>
            </button>

            <div id="sharedEVsInner" class="collapse show">
                <div class="sev-body">
                    <div class="sev-row">
                        <small>Shared EVs</small>
                        <strong id="shared-evs-v5-total">0</strong>
                    </div>
                    <div class="sev-row">
                        <small>Multiplier</small>
                        <strong id="shared-evs-v5-multiplier">0.00×</strong>
                    </div>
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
                        <button id="shared-evs-v5-toggle" type="button"
                                class="btn btn-sm btn-success sev-switch"
                                role="switch" aria-checked="true" aria-label="Share party EVs">
                            <span id="shared-evs-v5-toggle-text">ON</span>
                        </button>
                    </div>
                </div>
            </div>
        `;

        body.appendChild(panel);

        document
            .getElementById('shared-evs-v5-toggle')
            .addEventListener('click', toggleSharing);
    }

    // -----------------------------------------------
    // INTERFACE UPDATE (diffed, minimal DOM writes)
    // -----------------------------------------------

    function setText(id, value) {
        const element = document.getElementById(id);
        if (!element) return;
        value = String(value);
        if (element.textContent !== value) {
            element.textContent = value;
        }
    }

    function refreshInterface() {
        if (typeof App === 'undefined' || !App.game?.party?.caughtPokemon) return;

        // If the game re-rendered the left column, the panel
        // may have been wiped: rebuild it so values show again.
        if (!document.getElementById(CONFIG.PANEL_ID)) {
            createScriptsContainer();
            createInterface();
        }
        if (!document.getElementById(CONFIG.PANEL_ID)) return;

        let stats;
        try {
            stats = computeStats();
        } catch (error) {
            console.error('[Shared EVs] Stats:', error);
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

        setText('shared-evs-v5-header',
            stats.shared.toLocaleString('en-US') + ' (' +
            stats.multiplier.toFixed(2) + '×)');

        const dot = document.getElementById('shared-evs-v5-dot');
        if (dot) {
            const dotClass = 'sev-dot ' + (enabled ? 'on' : 'off');
            if (dot.className !== dotClass) dot.className = dotClass;
        }

        const button = document.getElementById('shared-evs-v5-toggle');
        if (button) {
            const state = enabled ? 'true' : 'false';
            if (button.getAttribute('aria-checked') !== state) {
                button.setAttribute('aria-checked', state);
            }
            button.classList.toggle('btn-success', enabled);
            button.classList.toggle('btn-danger', !enabled);
        }
        setText('shared-evs-v5-toggle-text', enabled ? 'ON' : 'OFF');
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
                if (typeof observable?.subscribe === 'function') {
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
        // observePokemon() already triggers a full refresh.
        const list = App.game.party.caughtPokemon;
        if (ko.isObservable(list) && !partySubscription) {
            partySubscription = list.subscribe(() => observePokemon());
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

        if (oldEVs && typeof oldEVs.notifySubscribers === 'function') {
            oldEVs.notifySubscribers(pokemon.evs());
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

        // Warn instead of throwing: a throw here made the loader
        // log an error every 500ms forever.
        if (prototype.__sharedEVsV5Patched) {
            console.warn('[Shared EVs] calculateEVs already patched, skipping');
            return;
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
        // The patched calculateEVs reads enabledObservable, so all
        // pokemon.evs computeds are invalidated automatically.
        enabledObservable(enabled);
        saveSettings();

        for (const pokemon of getPokemonList()) {
            if (typeof pokemon.calculateEVAttackBonus === 'function') {
                pokemon.calculateEVAttackBonus();
            }
            if (typeof pokemon._attack === 'function') {
                pokemon._attack();
            }
        }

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
        refreshInterface();

        initialized = true;
        window.__sharedEVsV5Initialized = true;

        console.log('[Shared EVs] Version 5.3.1 initialized!', {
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

                // Lightweight fallback: observePokemon() already
                // refreshes totals and the interface when needed.
                window.setInterval(() => {
                    try {
                        observePokemon();
                    } catch (error) {
                        console.error('[Shared EVs] Update error:', error);
                    }
                }, CONFIG.FALLBACK_INTERVAL);
            } else if (++loaderRetries >= CONFIG.LOADER_MAX_RETRIES) {
                // Stop retrying instead of logging forever
                // (e.g. left-column never rendered).
                window.clearInterval(loader);
                console.warn('[Shared EVs] Initialization aborted after',
                    loaderRetries, 'retries');
            }
        } catch (error) {
            console.error('[Shared EVs] Initialization error:', error);
        }
    }, CONFIG.LOADER_INTERVAL);

})();
