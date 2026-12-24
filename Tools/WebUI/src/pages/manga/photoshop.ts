import type { Layer, LayerTextData } from 'ag-psd';
import type { Item, SavedInk } from './api';

export interface Dialogue {
  name: string; contents: string; font: string; vertical: boolean;
  size: number; color: number; x: number; y: number; width: number; height: number;
}

export function dialogue(item: Item, ink: SavedInk, number: number): Dialogue {
  const [x, y, right, bottom] = ink.bounds;
  const points = Array.from(item.target_text.replace(/\r\n?/g, '\n'));
  const starts = new Set(ink.breaks);
  const contents = points.map((c, i) =>
    starts.has(i) && i > 0 && c !== '\n' && points[i - 1] !== '\n' ? '\n' + c : c).join('');
  const font = ink.font.replace(/\.(otf|ttf|ttc)$/i, '');
  return { name: 'Text ' + String(number).padStart(3, '0'), contents, x, y, width: right - x,
    height: bottom - y, size: ink.size, color: ink.color, vertical: ink.direction === 'vertical',
    font: /^[\w-]{1,100}$/.test(font) ? font : 'SourceHanSansCN-Medium' };
}

export function textLayers(d: Dialogue): Layer[] {
  // The PSD writer cannot safely serialize vertical type. Store one editable type layer per
  // column. The companion script delegates native vertical composition to Photoshop.
  const columns = d.vertical ? d.contents.split('\n') : [d.contents];
  return columns.map((column, i) => {
    const x = d.vertical ? d.x + d.width * (1 - (i + 0.5) / columns.length) : d.x + d.width / 2;
    const text = d.vertical ? Array.from(column).join('\n') : column;
    const y = d.y + (d.height - text.split('\n').length * d.size) / 2 + d.size * 0.88;
    const type: LayerTextData = {
      text, transform: [1, 0, 0, 1, x, y], antiAlias: 'smooth', shapeType: 'point',
      paragraphStyle: { justification: 'center' },
      style: { font: { name: d.font }, fontSize: d.size, autoLeading: false, leading: d.size,
        fillColor: { r: d.color, g: d.color, b: d.color } },
    };
    return { name: d.name + (columns.length > 1 ? ' · ' + (i + 1) : ''), text: type };
  }).filter(layer => layer.text.text.trim());
}

export function photoshopScript(items: Dialogue[]) {
  // Only a JSON literal crosses the data/code boundary. ASCII escapes also work with legacy ExtendScript.
  const data = JSON.stringify(items).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return [
    '#target photoshop',
    '(function () {',
    '  var rows = ' + data + ';',
    '  var base = new File(new File($.fileName).parent.fsName + "/clean.png");',
    '  if (!base.exists) throw new Error("Extract the complete folder before running this script.");',
    '  var oldUnits = app.preferences.rulerUnits, oldType = app.preferences.typeUnits;',
    '  try {',
    '    app.preferences.rulerUnits = Units.PIXELS;',
    '    app.preferences.typeUnits = TypeUnits.POINTS;',
    '    var alreadyOpen = false;',
    '    for (var n = 0; n < app.documents.length; ++n) {',
    '      try { if (app.documents[n].fullName.fsName === base.fsName) alreadyOpen = true; }',
    '      catch (e) { if (app.documents[n].saved) throw e; }',
    '    }',
    '    if (alreadyOpen) throw new Error("Close clean.png before importing its text.");',
    '    var src = app.open(base), doc = src.duplicate("AiNiee - Editable");',
    '    src.close(SaveOptions.DONOTSAVECHANGES);',
    '    var fonts = {}, i, f;',
    '    for (i = 0; i < app.fonts.length; ++i) { f = app.fonts[i]; fonts[f.postScriptName] = true; }',
    '    for (i = 0; i < rows.length; ++i) {',
    '      var row = rows[i], layer = doc.artLayers.add();',
    '      layer.kind = LayerKind.TEXT;',
    '      var text = layer.textItem, c = new SolidColor();',
    '      text.kind = TextType.POINTTEXT;',
    '      text.direction = row.vertical ? Direction.VERTICAL : Direction.HORIZONTAL;',
    '      if (fonts[row.font]) text.font = row.font;',
    '      text.size = new UnitValue(row.size * 72 / doc.resolution, "pt");',
    '      c.rgb.red = row.color; c.rgb.green = row.color; c.rgb.blue = row.color;',
    '      text.color = c;',
    '      text.justification = Justification.CENTER;',
    '      text.position = [new UnitValue(row.x + row.width / 2, "px"), new UnitValue(row.y + row.height / 2, "px")];',
    '      text.contents = row.contents.replace(/\\n/g, "\\r");',
    '      layer.name = row.name;',
    '      var b = layer.bounds;',
    '      var dx = row.x + (row.width - b[0].as("px") - b[2].as("px")) / 2;',
    '      var dy = row.y + (row.height - b[1].as("px") - b[3].as("px")) / 2;',
    '      layer.translate(new UnitValue(dx, "px"), new UnitValue(dy, "px"));',
    '    }',
    '  } finally {',
    '    app.preferences.typeUnits = oldType;',
    '    app.preferences.rulerUnits = oldUnits;',
    '  }',
    '}());',
  ].join('\r\n');
}
