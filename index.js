'use strict';

/**
 * Blackmagic Design MultiView 16 — Companion Module (Kurzversion)
 * - NEU: set_input_label (mit Variablen)
 * - NEU: rename_source wird übersteuert und löst Variablen im "New label" Feld auf
 */

// Versuche, die Videohub-Basis zu laden (das MV16-Modul “extendet” sie).
let VideohubBase;
try {
  VideohubBase = require('companion-module-bmd-videohub');
} catch (e1) {
  try {
    VideohubBase = require('../companion-module-bmd-videohub');
  } catch (e2) {
    // Minimaler Fallback (nur damit das File auch ohne Base nicht crasht)
    VideohubBase = class {
      constructor(system, id, config) {
        this.system = system;
        this.id = id;
        this.config = config || {};
        this.log = (...args) => console.log('[mv16]', ...args);
        this.status = () => {};
      }
      init() {}
      destroy() {}
      updateConfig(cfg) { this.config = cfg || {}; }
      setActions() {}
    };
  }
}

/** Variablen (inkl. Local Variables) parsen – kompatibel mit 2.x/3.x */
async function parseVarsCompat(self, context, input) {
  const raw = input == null ? '' : String(input);

  // Companion 3.x+: Kontext-Parser
  if (context && typeof context.parseVariablesInString === 'function') {
    return await context.parseVariablesInString(raw);
  }

  // Instanz hat evtl. selbst eine Parser-Methode
  if (self && typeof self.parseVariablesInString === 'function') {
    return await self.parseVariablesInString(raw);
  }

  // Legacy 2.x
  if (self && self.system && typeof self.system.emit === 'function') {
    return await new Promise((resolve) => {
      try {
        self.system.emit('variable_parse', raw, (v) => resolve(v));
      } catch {
        resolve(raw);
      }
    });
  }

  return raw;
}

/** Textblock über vorhandene TCP-Methoden senden */
async function sendTextBlock(self, block) {
  if (!block) return;
  try {
    if (typeof self.sendCommand === 'function') return await self.sendCommand(block);
    if (self.socket && typeof self.socket.send === 'function') return self.socket.send(block);
    if (self.tcp && typeof self.tcp.send === 'function') return self.tcp.send(block);
    if (typeof self.sendRaw === 'function') return await self.sendRaw(block);
  } catch (e) {
    self.log('error', `Send failed: ${e?.message || e}`);
    return;
  }
  self.log('error', 'No TCP sender available to deliver command');
}

class instance extends VideohubBase {
  constructor(system, id, config) {
    super(system, id, config);
    this.outputCount = typeof this.outputCount === 'number' ? this.outputCount : 16;
  }

  init(config) {
    super.init(config);
    this.updateActions();
  }

  destroy() {
    try { super.destroy(); } catch {}
  }

  updateConfig(config) {
    super.updateConfig(config);
    this.updateActions();
  }

  /** Actions definieren */
  updateActions() {
    const actions = {};

    // -------- Übersteuerung: "Rename source" mit Variablen im Label --------
    actions['rename_source'] = {
      label: 'Rename source',
      options: [
        {
          type: 'dropdown',
          id: 'source',
          label: 'Source',
          default: 1,
          choices: Array.from({ length: 16 }, (_, i) => ({ id: i + 1, label: String(i + 1) })),
        },
        {
          type: 'textinput',
          id: 'label',
          label: 'New label',
          default: '',
          useVariables: true, // <- Variablen-Icon + Local Variables
        },
      ],
    };

    // -------- Unsere zusätzliche Action: Set input label (MV16) --------
    actions['set_input_label'] = {
      label: 'Set input label (MV16)',
      options: [
        { type: 'number', id: 'input', label: 'Input (1–16)', min: 1, max: 16, default: 1, step: 1 },
        { type: 'textinput', id: 'label', label: 'Label text', default: '', useVariables: true },
      ],
    };

    // -------- Bestehende MV16-spezifische Settings --------
    actions['route_solo'] = {
      label: 'Route SOLO output to source',
      options: [{ type: 'number', id: 'source', label: 'Source (1–16)', min: 1, max: 16, default: 1, step: 1 }],
    };

    actions['route_audio'] = {
      label: 'Route AUDIO output to source',
      options: [{ type: 'number', id: 'source', label: 'Source (1–16)', min: 1, max: 16, default: 1, step: 1 }],
    };

    actions['set_solo'] = {
      label: 'Enable SOLO mode',
      options: [
        { type: 'dropdown', id: 'setting', label: 'Solo enabled', default: 'true', choices: [{ id: 'true', label: 'On' }, { id: 'false', label: 'Off' }] },
      ],
    };

    actions['set_layout'] = {
      label: 'Set layout',
      options: [
        { type: 'dropdown', id: 'setting', label: 'Layout', default: '4x4', choices: [
          { id: '4x4', label: 'Grid 4x4' }, { id: '3x3', label: 'Grid 3x3' }, { id: '2x2', label: 'Grid 2x2' }, { id: 'solo', label: 'Solo (1-Up)' },
        ]},
      ],
    };

    actions['set_format'] = {
      label: 'Set output format',
      options: [
        { type: 'dropdown', id: 'setting', label: 'Format', default: 'auto', choices: [
          { id: 'auto', label: 'Auto' }, { id: '1080p', label: '1080p' }, { id: '1080i', label: '1080i' }, { id: '720p', label: '720p' }, { id: '2160p', label: '2160p (UHD)' },
        ]},
      ],
    };

    actions['set_border'] = {
      label: 'Display border',
      options: [{ type: 'dropdown', id: 'setting', label: 'Border', default: 'true', choices: [{ id: 'true', label: 'On' }, { id: 'false', label: 'Off' }] }],
    };

    actions['set_labels'] = {
      label: 'Display labels',
      options: [{ type: 'dropdown', id: 'setting', label: 'Labels', default: 'true', choices: [{ id: 'true', label: 'On' }, { id: 'false', label: 'Off' }] }],
    };

    actions['set_meters'] = {
      label: 'Display audio meters',
      options: [{ type: 'dropdown', id: 'setting', label: 'Meters', default: 'true', choices: [{ id: 'true', label: 'On' }, { id: 'false', label: 'Off' }] }],
    };

    actions['set_tally'] = {
      label: 'Display SDI tally',
      options: [{ type: 'dropdown', id: 'setting', label: 'SDI tally', default: 'true', choices: [{ id: 'true', label: 'On' }, { id: 'false', label: 'Off' }] }],
    };

    this.setActions(actions);
  }

  /**
   * Action-Handler: variablefähige 'rename_source' + 'set_input_label'
   */
  async action(action, context) {
    try { super.action?.(action, context); } catch {}

    let cmd;
    const opt = action.options || {};

    switch (action.action) {
      // NEU: übersteuerte Videohub-Action
      case 'rename_source': {
        const idx = Number(opt.source) - 1; // Videohub ist 0-basiert
        const raw = opt.label ?? '';
        const resolved = await parseVarsCompat(this, context, raw);
        cmd = 'INPUT LABELS:\n' + idx + ' ' + resolved + '\n\n';
        break;
      }

      // Unsere zusätzliche Action
      case 'set_input_label': {
        const idx = Number(opt.input) - 1;
        const raw = opt.label ?? '';
        const resolved = await parseVarsCompat(this, context, raw);
        cmd = 'INPUT LABELS:\n' + idx + ' ' + resolved + '\n\n';
        break;
      }

      case 'route_solo':
        cmd = 'VIDEO OUTPUT ROUTING:\n' + this.outputCount + ' ' + opt.source + '\n\n';
        break;

      case 'route_audio':
        cmd = 'VIDEO OUTPUT ROUTING:\n' + (this.outputCount + 1) + ' ' + opt.source + '\n\n';
        break;

      case 'set_solo':
        cmd = 'CONFIGURATION:\n' + 'Solo enabled: ' + opt.setting + '\n\n';
        break;

      case 'set_layout':
        cmd = 'CONFIGURATION:\n' + 'Layout: ' + opt.setting + '\n\n';
        break;

      case 'set_format':
        cmd = 'CONFIGURATION:\n' + 'Output format: ' + opt.setting + '\n\n';
        break;

      case 'set_border':
        cmd = 'CONFIGURATION:\n' + 'Display border: ' + opt.setting + '\n\n';
        break;

      case 'set_labels':
        cmd = 'CONFIGURATION:\n' + 'Display labels: ' + opt.setting + '\n\n';
        break;

      case 'set_meters':
        cmd = 'CONFIGURATION:\n' + 'Display audio meters: ' + opt.setting + '\n\n';
        break;

      case 'set_tally':
        cmd = 'CONFIGURATION:\n' + 'Display SDI tally: ' + opt.setting + '\n\n';
        break;

      default:
        break;
    }

    if (cmd) await sendTextBlock(this, cmd);
  }
}

module.exports = instance;


