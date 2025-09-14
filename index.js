'use strict';

/**
 * Blackmagic Design MultiView 16 — Companion Module
 * Erweiterung: set_input_label mit Variable-Parsing (inkl. Local Variables)
 *
 * Hinweis:
 *  - Dieses Modul “emuliert” einen Videohub-Client: Befehle werden als Textblöcke über TCP/9990 gesendet.
 *  - Routing/Naming werden normalerweise im Videohub-Modul abgebildet; hier fügen wir
 *    eine eigene Label-Action hinzu, die Variablen unterstützt.
 */

// Versuche, die Videohub-Basis zu laden (das MV16-Modul “extendet” sie).
let VideohubBase;
try {
  VideohubBase = require('companion-module-bmd-videohub');
} catch (e1) {
  try {
    // Fallback für manche Setups
    VideohubBase = require('../companion-module-bmd-videohub');
  } catch (e2) {
    // Letzter Fallback: ohne Base weiterarbeiten (nur die hier definierten Befehle funktionieren)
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

/** kleine Helferfunktion: Variablen (inkl. Local Variables) parsen */
async function parseVarsCompat(self, context, input) {
  const raw = input == null ? '' : String(input);

  // Companion 3.x+: Kontext-Parser (empfohlen)
  if (context && typeof context.parseVariablesInString === 'function') {
    return await context.parseVariablesInString(raw);
  }

  // Falls Instanz bereits eine Parser-Methode besitzt
  if (self && typeof self.parseVariablesInString === 'function') {
    return await self.parseVariablesInString(raw);
  }

  // Legacy 2.x: system.emit('variable_parse', ...)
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

/** robuste Sendefunktion — versucht mehrere mögliche Socket-Methoden */
async function sendTextBlock(self, block) {
  if (!block) return;

  try {
    if (typeof self.sendCommand === 'function') {
      return await self.sendCommand(block);
    }
    if (self.socket && typeof self.socket.send === 'function') {
      return self.socket.send(block);
    }
    if (self.tcp && typeof self.tcp.send === 'function') {
      return self.tcp.send(block);
    }
    // Manche Videohub-Basen stellen write/sendRaw zur Verfügung
    if (typeof self.sendRaw === 'function') {
      return await self.sendRaw(block);
    }
  } catch (e) {
    self.log('error', `Send failed: ${e?.message || e}`);
    return;
  }

  self.log('error', 'No TCP sender available to deliver command');
}

class instance extends VideohubBase {
  constructor(system, id, config) {
    super(system, id, config);
    /** Anzahl der sichtbaren “Fenster”-Outputs des MV16 (zur Sicherheit Default 16) */
    this.outputCount = typeof this.outputCount === 'number' ? this.outputCount : 16;
  }

  init(config) {
    super.init(config);
    this.updateActions();
  }

  destroy() {
    try {
      super.destroy();
    } catch {}
  }

  updateConfig(config) {
    super.updateConfig(config);
    this.updateActions();
  }

  /**
   * Actions definieren
   * Wir ergänzen eine neue Action `set_input_label` mit useVariables: true
   * und belassen die bestehenden MV16-spezifischen Actions (solo/layout/etc.).
   */
  updateActions() {
    const actions = {};

    // ——— NEU: Input-Label setzen (mit Variablen) ———
    actions['set_input_label'] = {
      label: 'Set input label (MV16)',
      options: [
        {
          type: 'number',
          id: 'input',
          label: 'Input (1–16)',
          min: 1,
          max: 16,
          default: 1,
          step: 1,
        },
        {
          type: 'textinput',
          id: 'label',
          label: 'Label text',
          default: '',
          useVariables: true, // <- zeigt Variablen-Picker & erlaubt Local Variables
        },
      ],
    };

    // ——— Bestehende, typische MV16-spezifische Actions (wie im Original) ———
    // Hinweis: Routing/Naming “Hauptfunktionen” bleiben im Videohub-Modul.
    actions['route_solo'] = {
      label: 'Route SOLO output to source',
      options: [
        { type: 'number', id: 'source', label: 'Source (1–16)', min: 1, max: 16, default: 1, step: 1 },
      ],
    };

    actions['route_audio'] = {
      label: 'Route AUDIO output to source',
      options: [
        { type: 'number', id: 'source', label: 'Source (1–16)', min: 1, max: 16, default: 1, step: 1 },
      ],
    };

    actions['set_solo'] = {
      label: 'Enable SOLO mode',
      options: [
        { type: 'dropdown', id: 'setting', label: 'Solo enabled', default: 'true', choices: [
          { id: 'true', label: 'On' },
          { id: 'false', label: 'Off' },
        ]},
      ],
    };

    actions['set_layout'] = {
      label: 'Set layout',
      options: [
        // Die genauen Werte sind Geräte-Firmware-abhängig; häufige Presets:
        { type: 'dropdown', id: 'setting', label: 'Layout', default: '4x4', choices: [
          { id: '4x4', label: 'Grid 4x4' },
          { id: '3x3', label: 'Grid 3x3' },
          { id: '2x2', label: 'Grid 2x2' },
          { id: 'solo', label: 'Solo (1-Up)' },
        ]},
      ],
    };

    actions['set_format'] = {
      label: 'Set output format',
      options: [
        { type: 'dropdown', id: 'setting', label: 'Format', default: 'auto', choices: [
          { id: 'auto', label: 'Auto' },
          { id: '1080p', label: '1080p' },
          { id: '1080i', label: '1080i' },
          { id: '720p', label: '720p' },
          { id: '2160p', label: '2160p (UHD)' },
        ]},
      ],
    };

    actions['set_border'] = {
      label: 'Display border',
      options: [
        { type: 'dropdown', id: 'setting', label: 'Border', default: 'true', choices: [
          { id: 'true', label: 'On' },
          { id: 'false', label: 'Off' },
        ]},
      ],
    };

    actions['set_labels'] = {
      label: 'Display labels',
      options: [
        { type: 'dropdown', id: 'setting', label: 'Labels', default: 'true', choices: [
          { id: 'true', label: 'On' },
          { id: 'false', label: 'Off' },
        ]},
      ],
    };

    actions['set_meters'] = {
      label: 'Display audio meters',
      options: [
        { type: 'dropdown', id: 'setting', label: 'Meters', default: 'true', choices: [
          { id: 'true', label: 'On' },
          { id: 'false', label: 'Off' },
        ]},
      ],
    };

    actions['set_tally'] = {
      label: 'Display SDI tally',
      options: [
        { type: 'dropdown', id: 'setting', label: 'SDI tally', default: 'true', choices: [
          { id: 'true', label: 'On' },
          { id: 'false', label: 'Off' },
        ]},
      ],
    };

    this.setActions(actions);
  }

  /**
   * Führt eine Action aus
   * Wichtig: für `set_input_label` wird der Text mit Variablen-Auflösung verarbeitet.
   *
   * @param {Object} action
   */
  async action(action, context) {
    // Super aufrufen, damit ggf. Basis-Handling greift
    try {
      if (super.action) {
        super.action(action, context);
      }
    } catch {}

    let cmd;
    const opt = action.options || {};

    // Haupt-Routing/Naming sind im Videohub-Modul; hier spezielle MV16-Funktionen
    switch (action.action) {
      // ——— NEU: Input-Label setzen (mit Variablen) ———
      case 'set_input_label': {
        const idx = Number(opt.input) - 1; // Protokoll ist 0-basiert
        const raw = opt.label ?? '';
        const resolved = await parseVarsCompat(this, context, raw);

        // Videohub-Protokoll: INPUT LABELS:\n<index> <text>\n\n
        cmd = 'INPUT LABELS:\n' + idx + ' ' + resolved + '\n\n';
        break;
      }

      case 'route_solo':
        // SOLO-Output wird häufig als „outputCount“ adressiert
        cmd = 'VIDEO OUTPUT ROUTING:\n' + this.outputCount + ' ' + opt.source + '\n\n';
        break;

      case 'route_audio':
        // Audio-Out oft „outputCount + 1“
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
        // nicht von uns – Base/Videohub macht evtl. etwas damit
        break;
    }

    if (cmd) {
      await sendTextBlock(this, cmd);
    }
  }
}

module.exports = instance;

