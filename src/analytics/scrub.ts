/** Removes network identifiers and device names from every string that leaves the phone. */

export interface KnownDevice {
  name?: string | null;
  address?: string | null;
  id?: string | null;
  identifier?: string | null;
}

const IPV4 = String.raw`(?:\d{1,3}\.){3}\d{1,3}`;
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)\]]+/gi;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const MAC = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi;
// Only "::" or five or more colons count, so clock times and file:line:column survive.
const IPV6 = /(?<![\w:.])\[?(?=[0-9a-f.]*:)(?:[0-9a-f]{0,4}:){2,7}(?:[0-9a-f.]{0,15})(?:%[\w.-]+)?\]?(?::\d{1,5})?(?![g-z_])/gi;
const HOST_BEFORE_IP = new RegExp(String.raw`[\w.-]+\/(?=\[?(?:${IPV4}|[0-9a-f]*:[0-9a-f]*:))`, 'gi');
const IPV4_PORT = new RegExp(String.raw`(?<![\d.])${IPV4}(?::\d{1,5})?(?!\.?\d)`, 'g');
const LOCAL_NAME = /(?<![\w.-])(?:[\w-]+\.)*[\w-]+\.(?:local|lan|home|internal|arpa)\b\.?(?::\d{1,5})?/gi;
// A dotted name ending in one all-lower or all-upper label. Class names (mixed case),
// source file names and the expressions quoted by JS errors are left alone.
const HOSTNAME = /(?<![\w.$-])(?<!(?:property|function|method|reading|evaluating|module) ['"])(?!(?:java|javax|kotlin|android|androidx)\.)(?:[A-Za-z0-9_-]+\.)+(?!(?:js|jsx|ts|tsx|kt|java|json|bundle|so)\b)(?:[a-z]{2,24}|[A-Z]{2,24})(?![\w-]|\.\w)(?::\d{1,5})?/g;
const LOCALHOST = /\blocalhost(?::\d{1,5})?\b/gi;
const PEER_HOST_PORT = /\b(to|from|host|at)(\s+\/?)[a-z][\w-]*:\d{2,5}\b/gi;
const PORT = /\bport(\s*[=:]?\s*)\d{1,5}\b/gi;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const PREFIXED_ID = /\b(uuid|usn|udn|serial(?:[ -]?number)?|identifier|device[ -]?id)(\s*[:=]\s*)[\w:.-]+/gi;
const LONG_HEX = /\b(?=[a-f]*\d)[0-9a-f]{12,}\b/gi;
// Roku and similar serials: upper-case letters and digits mixed.
const SERIAL = /\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{10,}\b/g;
// Quoted text may be a device name. Property and function names in JS errors are kept.
const QUOTED = /(?<!(?:property|function|method|reading|evaluating|module) )(?<![\w])(["'“‘])(?:(?!\1)[^\n"“”]){1,80}?(["'”’])(?![\w])/g;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function removeKnown(text: string, devices: readonly KnownDevice[]): string {
  const terms = devices
    .flatMap(device => [device.name, device.address, device.id, device.identifier])
    .filter((term): term is string => typeof term === 'string' && term.trim().length >= 3)
    .sort((a, b) => b.length - a.length);
  return terms.reduce(
    (result, term) => result.replace(new RegExp(`(?<![A-Za-z0-9])${escape(term)}(?![A-Za-z0-9])`, 'gi'), '<device>'),
    text,
  );
}

/**
 * `code` is for class names, function names and file names, where dotted and
 * quoted text is source code rather than a hostname or a device name.
 */
export function scrubString(input: string, devices: readonly KnownDevice[] = [], code = false): string {
  let text = removeKnown(input, devices)
    .replace(URL_PATTERN, '<url>')
    .replace(EMAIL, '<email>')
    .replace(MAC, '<mac>')
    .replace(HOST_BEFORE_IP, '<host>/')
    .replace(IPV6, match => (match.includes('::') || match.split(':').length > 5 ? '<ip>' : match))
    .replace(IPV4_PORT, '<ip>')
    .replace(UUID, '<id>')
    .replace(LONG_HEX, '<id>');
  if (code) return text;
  text = text
    .replace(LOCAL_NAME, '<host>')
    .replace(QUOTED, '$1<name>$2')
    .replace(PREFIXED_ID, '$1$2<id>')
    .replace(SERIAL, '<id>')
    .replace(LOCALHOST, '<host>')
    .replace(PEER_HOST_PORT, '$1$2<host>')
    .replace(HOSTNAME, '<host>')
    .replace(PORT, 'port$1<port>');
  return text;
}
