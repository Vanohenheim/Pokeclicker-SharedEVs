// ==UserScript==
// @name         Pokeclicker - Shared EVs Rework
// @namespace    Pokeclicker.CustomScripts
// @version      5.3.0
// @description  Shared EVs - polished party panel with reactive auto-updates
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
                    --sev-bg: #0f172a;
                    --sev-surface: #111c33;
                    --sev-surface-2: #162440;
                    --sev-border: rgba(148, 163, 184, 0.22);
                    --sev-text: #f8fafc;
                    --sev-muted: #94a3b8;
                    --sev-accent: #34d399;
                    --sev-accent-2: #60a5fa;
                    --sev-danger: #fb7185;
                    background: var(--sev-bg);
                    border-top: 1px solid var(--sev-border);
                    color: var(--sev-text);
                    font-family: inherit;
                }
                #sharedEVsDisplay * { box-sizing: border-box; }
                #sharedEVsDisplay .sev-header {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px;
                    width: 100%;
                    padding: 10px 12px;
                    border: 0;
                    border-bottom: 1px solid var(--sev-border);
                    border-radius: 0;
                    background: linear-gradient(135deg, rgba(96, 165, 250, 0.16), rgba(52, 211, 153, 0.10)), var(--sev-bg);
                    color: var(--sev-text);
                    font: inherit;
                    text-align: left;
                    cursor: pointer;
                }
                #sharedEVsDisplay .sev-header:hover {
                    background: linear-gradient(135deg, rgba(96, 165, 250, 0.22), rgba(52, 211, 153, 0.14)), var(--sev-bg);
                }
                #sharedEVsDisplay .sev-header:focus-visible {
                    outline: 2px solid var(--sev-accent-2);
                    outline-offset: -2px;
                }
                #sharedEVsDisplay .sev-title {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    min-width: 0;
                }
                #sharedEVsDisplay .sev-icon {
                    width: 22px;
                    height: 22px;
                    flex: 0 0 auto;
                    color: var(--sev-accent);
                }
                #sharedEVsDisplay .sev-name {
                    font-weight: 700;
                    letter-spacing: 0.01em;
                }
                #sharedEVsDisplay .sev-header-meta {
                    display: flex;
                    align-items: center;
                    gap: 6px;
                    min-width: 0;
                }
                #sharedEVsDisplay .sev-header-summary {
                    max-width: 120px;
                    overflow: hidden;
                    color: var(--sev-muted);
                    font-size: 11px;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
                #sharedEVsDisplay .sev-dot {
                    width: 8px;
                    height: 8px;
                    flex: 0 0 auto;
                    border-radius: 50%;
                    background: #64748b;
                    box-shadow: 0 0 0 3px rgba(100, 116, 139, 0.12);
                }
                #sharedEVsDisplay .sev-dot.on {
                    background: var(--sev-accent);
                    box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.14);
                }
                #sharedEVsDisplay .sev-dot.off {
                    background: var(--sev-danger);
                    box-shadow: 0 0 0 3px rgba(251, 113, 133, 0.14);
                }
                #sharedEVsDisplay .sev-body { padding: 12px; }
                #sharedEVsDisplay .sev-hero {
                    display: grid;
                    grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
                    gap: 8px;
                    margin-bottom: 12px;
                }
                #sharedEVsDisplay .sev-stat {
                    padding: 10px;
                    border: 1px solid var(--sev-border);
                    border-radius: 10px;
                    background: var(--sev-surface);
                }
                #sharedEVsDisplay .sev-stat-label {
                    display: block;
                    color: var(--sev-muted);
                    font-size: 10px;
                    letter-spacing: 0.08em;
                    text-transform: uppercase;
                }
                #sharedEVsDisplay .sev-stat-value {
                    display: block;
                    margin-top: 2px;
                    font-size: 20px;
                    font-variant-numeric: tabular-nums;
                    line-height: 1.2;
                }
                #sharedEVsDisplay .sev-stat-primary .sev-stat-value { color: var(--sev-accent); }
                #sharedEVsDisplay .sev-stat-secondary .sev-stat-value {
                    color: var(--sev-accent-2);
                    font-size: 18px;
                }
                #sharedEVsDisplay .sev-section-label {
                    margin-bottom: 6px;
                    color: var(--sev-muted);
                    font-size: 10px;
                    font-weight: 700;
                    letter-spacing: 0.08em;
                    text-transform: uppercase;
                }
                #sharedEVsDisplay .sev-breakdown { display: grid; gap: 6px; }
                #sharedEVsDisplay .sev-row {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 8px;
                    padding: 5px 8px;
                    border-radius: 7px;
                    background: rgba(148, 163, 184, 0.06);
                    font-size: 12px;
                }
                #sharedEVsDisplay .sev-row small { color: var(--sev-muted); }
                #sharedEVsDisplay .sev-row span,
                #sharedEVsDisplay .sev-row strong { font-variant-numeric: tabular-nums; }
                #sharedEVsDisplay .sev-progress {
                    height: 6px;
                    margin: 10px 0;
                    overflow: hidden;
                    border-radius: 999px;
                    background: rgba(251, 113, 133, 0.35);
                }
                #sharedEVsDisplay .sev-progress-bar {
                    display: block;
                    width: 0;
                    height: 100%;
                    border-radius: inherit;
                    background: linear-gradient(90deg, var(--sev-accent), var(--sev-accent-2));
                    transition: width 0.25s ease;
                }
                #sharedEVsDisplay .sev-legend {
                    display: flex;
                    justify-content: space-between;
                    gap: 8px;
                    margin-bottom: 12px;
                    color: var(--sev-muted);
                    font-size: 11px;
                }
                #sharedEVsDisplay .sev-legend span {
                    display: inline-flex;
                    align-items: center;
                    gap: 5px;
                }
                #sharedEVsDisplay .sev-legend i {
                    width: 6px;
                    height: 6px;
                    border-radius: 50%;
                    background: var(--sev-accent);
                }
                #sharedEVsDisplay .sev-legend .sev-legend-off i { background: var(--sev-danger); }
                #sharedEVsDisplay .sev-toggle {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 12px;
                    padding: 10px;
                    border: 1px solid var(--sev-border);
                    border-radius: 10px;
                    background: var(--sev-surface-2);
                }
                #sharedEVsDisplay .sev-toggle-copy { display: grid; gap: 2px; }
                #sharedEVsDisplay .sev-toggle-title { font-size: 12px; font-weight: 600; }
                #sharedEVsDisplay .sev-toggle-hint {
                    color: var(--sev-muted);
                    font-size: 11px;
                    line-height: 1.35;
                }
                #sharedEVsDisplay .sev-switch {
                    display: inline-flex;
                    align-items: center;
                    gap: 7px;
                    flex: 0 0 auto;
                    padding: 4px 8px;
                    border: 1px solid var(--sev-border);
                    border-radius: 999px;
                    background: #1e293b;
                    color: var(--sev-muted);
                    cursor: pointer;
                    font: inherit;
                    font-size: 11px;
                    font-weight: 700;
                }
                #sharedEVsDisplay .sev-switch:hover { border-color: var(--sev-accent); }
                #sharedEVsDisplay .sev-switch:focus-visible {
                    outline: 2px solid var(--sev-accent-2);
                    outline-offset: 2px;
                }
                #sharedEVsDisplay .sev-switch-track {
                    position: relative;
                    width: 28px;
                    height: 16px;
                    border-radius: 999px;
                    background: #475569;
                    transition: background 0.2s ease;
                }
                #sharedEVsDisplay .sev-switch-thumb {
                    position: absolute;
                    top: 2px;
                    left: 2px;
                    width: 12px;
                    height: 12px;
                    border-radius: 50%;
                    background: #f8fafc;
                    transition: transform 0.2s ease;
                }
                #sharedEVsDisplay .sev-switch[aria-checked="true"] {
                    border-color: rgba(52, 211, 153, 0.45);
                    color: var(--sev-accent);
                }
                #sharedEVsDisplay .sev-switch[aria-checked="true"] .sev-switch-track { background: var(--sev-accent); }
                #sharedEVsDisplay .sev-switch[aria-checked="true"] .sev-switch-thumb { transform: translateX(12px); }
                #sharedEVsDisplay .sev-footer {
                    margin: 10px 2px 0;
                    color: var(--sev-muted);
                    font-size: 11px;
                    line-height: 1.4;
                }
                @media (max-width: 360px) {
                    #sharedEVsDisplay .sev-hero { grid-template-columns: 1fr; }
                    #sharedEVsDisplay .sev-header-summary { max-width: 90px; }
                }
            </style>

            <button class="sev-header" type="button" data-toggle="collapse"
                    data-target="#sharedEVsInner" aria-controls="sharedEVsInner"
                    aria-expanded="true">
                <span class="sev-title">
                    <svg class="sev-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"></circle>
                        <path d="M3 12h18" stroke="currentColor" stroke-width="2"></path>
                        <circle cx="12" cy="12" r="3" fill="currentColor"></circle>
                    </svg>
                    <span class="sev-name">Shared EVs</span>
                </span>
                <span class="sev-header-meta">
                    <span id="shared-evs-v5-dot" class="sev-dot on"></span>
                    <small id="shared-evs-v5-header" class="sev-header-summary">0 (0.00×)</small>
                </span>
            </button>

            <div id="sharedEVsInner" class="collapse show">
                <div class="sev-body">
                    <div class="sev-hero">
                        <div class="sev-stat sev-stat-primary">
                            <span class="sev-stat-label">Shared EVs</span>
                            <strong id="shared-evs-v5-total" class="sev-stat-value">0</strong>
                        </div>
                        <div class="sev-stat sev-stat-secondary">
                            <span class="sev-stat-label">Multiplier</span>
                            <strong id="shared-evs-v5-multiplier" class="sev-stat-value">0.00×</strong>
                        </div>
                    </div>

                    <div class="sev-section-label">Party breakdown</div>
                    <div class="sev-breakdown">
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
                    </div>

                    <div class="sev-progress" aria-hidden="true">
                        <span id="shared-evs-v5-resistant-bar" class="sev-progress-bar"></span>
                    </div>
                    <div class="sev-legend">
                        <span><i></i>Resistant</span>
                        <span class="sev-legend-off"><i></i>Non-resistant</span>
                    </div>

                    <div class="sev-toggle">
                        <div class="sev-toggle-copy">
                            <span class="sev-toggle-title">Share party EVs</span>
                            <span class="sev-toggle-hint">Resistant Pokémon use the shared total</span>
                        </div>
                        <button id="shared-evs-v5-toggle" type="button" class="sev-switch"
                                role="switch" aria-checked="true" aria-label="Share party EVs">
                            <span class="sev-switch-track" aria-hidden="true">
                                <span class="sev-switch-thumb"></span>
                            </span>
                            <span id="shared-evs-v5-toggle-text">ON</span>
                        </button>
                    </div>
                    <p class="sev-footer">EVs are shared across your entire party.</p>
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

    function setStyle(id, property, value) {
        const element = document.getElementById(id);
        if (element && element.style[property] !== value) {
            element.style[property] = value;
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

        const resistantPercent = stats.total > 0
            ? stats.resistant / stats.total * 100
            : 0;
        setStyle('shared-evs-v5-resistant-bar', 'width',
            resistantPercent.toFixed(2) + '%');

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

        console.log('[Shared EVs] Version 5.3.0 initialized!', {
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
