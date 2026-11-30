const hidden = '[已隐藏]';

// Match labelled credentials before converting Markdown into display text.
// Keep replacements bounded to the field or line that supplied the secret.
const settingName = '(?:pass(?:word|wd|phrase)|pwd|secret(?:[_ -]?(?:access[_ -]?)?key|[_ -]?id)?|access[_ -]?key(?:[_ -]?(?:id|secret))?|api[_ -]?(?:key|token)|client[_ -]?secret|(?:access|refresh|auth|session|private|github|bearer)[_ -]?token|token|private[_ -]?key|ssh[_ -]?(?:host|password|passphrase)|(?:db|database|redis|postgres|mysql|server)[_ -]?(?:host|ip|addr(?:ess)?|url|uri|dsn|user(?:name)?|pass(?:word|wd))|connection[_ -]?string|hostname|dsn|访问密钥|访问令牌|密钥|密码|口令|服务器(?:地址|主机|IP)|连接字符串)';
const prefix = '(?:[a-z0-9]{1,24}[_-]){0,3}';
const setting = new RegExp(
  String.raw`(?<![\w])["'\x60]?${prefix}${settingName}["'\x60]?(?:\*{1,3}|_{1,3})?[ \t]*[:：=][ \t]*(?:\*{1,3}|_{1,3})?[ \t]*(?:\r?\n[ \t]+)?`
  + String.raw`(?:"(?:\\.|[^"\\\r\n])*"?|'(?:\\.|[^'\\\r\n])*'?|\x60[^\x60\r\n]*\x60?|\[[^\]\r\n]*\]|[^\s,;\r\n|}<>&]+)`,
  'giu',
);
const tableSetting = new RegExp(`^${prefix}${settingName}$`, 'iu');
const header = /\b(?:proxy-authorization|authorization|cookie|set-cookie|x-api-key|x-auth-token)\s*:\s*[^\r\n|]+/giu;
const auth = /\b(?:Basic[ \t]+[a-z0-9+/=]{8,}|Bearer[ \t]+[a-z0-9._~+/=-]{6,})/giu;
const connection = /\b(?:(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?|mssql|sqlserver|ssh|sftp|scp|ftps?|jdbc:[a-z0-9]+):\/\/[^\s<>\])"`]+|https?:\/\/[^\s<>\])"`]*@[^\s<>\])"`]+)|\b[a-z0-9._-]+@(?:\[[0-9a-f:]+\]|[a-z0-9._-]+)(?=:\d+\b|:\/?[^\s]|\s|$)/giu;
const command = /(?<![\w-])(?:ssh|scp|sftp)[ \t]+(?:[^\r\n|;"`]{1,512}@[^\r\n|;"`]+|(?:-\S{1,128}[ \t]+){0,8}(?:\[[0-9a-f:]+\]|\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(?=[\s;"`|]|$)[^\r\n|;"`]*)/giu;
const token = /\b(?:AKIA[A-Z0-9]{16}|ASIA[A-Z0-9]{16}|LTAI[a-z0-9]{12,}|(?:gh[pousr]_|github_pat_|hf_|xox[baprs]-|sk-(?:proj-|ant-)?)[a-z0-9_-]{12,}|eyJ[a-z0-9_-]{5,}\.eyJ[a-z0-9_-]{5,}\.[a-z0-9_-]{5,})\b/giu;
const secretBlock = /-----BEGIN (?:[A-Z0-9 ]{0,32} )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]{0,32} )?PRIVATE KEY-----|$)/g;
const address = /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])/g;

function redactTables(value: string) {
  if (!value.includes('|')) return value;
  const lines = value.split('\n');
  let sensitiveColumns: boolean[] = [];
  const key = (cell: string) => tableSetting.test(cell.trim().replace(/^[*`_'"]+|[*`_'"]+$/g, ''));
  for (let index = 0; index < lines.length; index++) {
    const row = lines[index].trim();
    if (!row.startsWith('|') || !row.endsWith('|')) {
      sensitiveColumns = [];
      continue;
    }
    const cells = row.slice(1, -1).split(/(?<!\\)\|/);
    const bare = (part: string) => /^\s*:?-+:?\s*$/.test(part);
    if (cells.every(bare)) continue;
    if (/^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(lines[index + 1] || '')) {
      sensitiveColumns = cells.map(key);
      continue;
    }
    const keyValueRow = key(cells[0]);
    if (!keyValueRow && !sensitiveColumns.some(Boolean)) continue;
    lines[index] = '|' + cells.map((cell, column) =>
      sensitiveColumns[column] || (keyValueRow && column > 0) ? ` ${hidden} ` : cell,
    ).join('|') + '|';
  }
  return lines.join('\n');
}

export function redactSensitiveText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const safe = value
    .replace(secretBlock, hidden)
    .replace(header, hidden)
    .replace(auth, hidden)
    .replace(command, hidden)
    .replace(/(?<![\w])(?:--(?:password|passwd|api[-_]key|token|secret)(?:[ \t]+|=)|-u[ \t]+)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s;"`|]+)/giu, hidden)
    .replace(setting, hidden)
    .replace(connection, hidden)
    .replace(token, hidden)
    .replace(address, (value) => value.split('.').every((octet) => Number(octet) <= 255) ? hidden : value);
  return redactTables(safe);
}

export function displayText(value: unknown, maximum = 255): string {
  const safe = redactSensitiveText(value).trim();
  return safe.length <= maximum
    ? safe
    : [...safe].slice(0, maximum).join('');
}

export function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').toLowerCase();
}

/** Discard Markdown syntax for excerpts after inspecting the original text. */
export function displayBody(content: unknown, title: unknown): string {
  const safe = redactSensitiveText(content)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/!\[(?:[^\[\]\r\n]|\[[^\]\r\n]*\])*\](?:\((?:[^()\r\n]|\([^()\r\n]*\))*\)|\[[^\]\r\n]*\])?/g, ' ')
    .replace(/\[([^\]\r\n]+)\]\((?:[^()\r\n]|\([^()\r\n]*\))*\)/g, '$1')
    .replace(/\[([^\]\r\n]+)\]\[[^\]\r\n]*\]/g, '$1');
  const lines = safe.split(/\r?\n/);
  const plainTitle = normalizeSearchText(displayText(title)).replace(/\s+/g, ' ');
  const segments: string[] = [];
  let firstText = true;
  for (const line of lines) {
    if (/^\s{0,3}(?:`{3,}|~{3,}|[|\s:-]+$|\[[^\]]+\]:)/.test(line)) continue;
    const heading = /^\s{0,3}#{1,6}\s+/.test(line);
    const plain = line
      .replace(/^\s*(?:(?:>\s*)+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|#{1,6}\s+)/, '')
      .replace(/<\/?[a-z][^>\r\n]*>/gi, ' ')
      .replace(/(?<!\w)(\*{1,3}|_{1,3}|~~|`)(\S.*?)\1(?!\w)/g, '$2')
      .replace(/\s+/g, ' ')
      .trim();
    if (!plain) continue;
    if (firstText && heading && normalizeSearchText(plain) === plainTitle) {
      firstText = false;
      continue;
    }
    firstText = false;
    segments.push(plain);
  }
  // Formats such as emphasis and line wrapping can split a setting label.
  return redactSensitiveText(segments.join(' ')).trim();
}
