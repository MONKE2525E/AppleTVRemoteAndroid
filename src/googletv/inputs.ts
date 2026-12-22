/** One way of switching a Google TV to an HDMI port. */
export interface InputMethod {
  kind: 'key' | 'link';
  /** What to launch for HDMI 1 to 4. */
  ports: [string, string, string, string];
}

type Ports = InputMethod['ports'];
const link = (service: string, inputs: Ports): InputMethod => ({
  kind: 'link',
  ports: inputs.map(input => `content://android.media.tv/passthrough/${encodeURIComponent(`${service}/${input}`)}`) as Ports,
});

/** Android's own HDMI keys. Many makers ignore them. */
const KEYS: InputMethod = { kind: 'key', ports: ['key:243', 'key:244', 'key:245', 'key:246'] };

// Otherwise the TV opens an input by a name its maker chose. These come from owners' reports.
const HISENSE = link('com.hisense.tv.hitvinput/.hdmi.HdmiTvInputService', ['HW2', 'HW3', 'HW4', 'HW5']);
const TCL = link('com.tcl.tvinput/.passthroughinput.TvPassThroughService', ['HW1413744128', 'HW1413744384', 'HW1413744640', 'HW1413745664']);
/** Philips and others with the same maker's chip. */
const MEDIATEK = link('com.mediatek.tvinput/.hdmi.HDMIInputService', ['HW5', 'HW6', 'HW7', 'HW8']);

/** What to try, likeliest first. `model` starts with the maker's name. */
export function inputMethods(model: string | null): InputMethod[] {
  if (/hisense/i.test(model ?? '')) return [HISENSE, KEYS, MEDIATEK];
  if (/tcl/i.test(model ?? '')) return [TCL, KEYS, MEDIATEK];
  return [KEYS, MEDIATEK];
}
