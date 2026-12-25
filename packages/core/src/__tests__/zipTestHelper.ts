// Builds zip bytes by hand for tests: local headers, central directory and end
// record. Entries are stored (method 0) unless `method`/`raw` say otherwise.

export interface TestZipEntry {
  name: string | Uint8Array;
  data?: Uint8Array;
  method?: number;
  flags?: number;
}

export interface TestZipOptions {
  comment?: Uint8Array;
  /** Extra bytes written between the central directory and the end record. */
  gap?: Uint8Array;
}

function le16(n: number): number[] {
  return [n & 0xff, (n >> 8) & 0xff];
}
function le32(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
}

export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export interface BuiltZip {
  bytes: Uint8Array;
  directoryOffset: number;
  directorySize: number;
  endOffset: number;
}

export function buildZip(
  entries: TestZipEntry[],
  opts: TestZipOptions = {},
): BuiltZip {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = typeof e.name === "string" ? utf8(e.name) : e.name;
    const data = e.data ?? new Uint8Array(0);
    const method = e.method ?? 0;
    const flags = e.flags ?? 0x800;
    const local = concat(
      Uint8Array.from([
        ...le32(0x04034b50),
        ...le16(20),
        ...le16(flags),
        ...le16(method),
        ...le32(0),
        ...le32(0),
        ...le32(data.length),
        ...le32(data.length),
        ...le16(name.length),
        ...le16(0),
      ]),
      name,
      data,
    );
    const central = concat(
      Uint8Array.from([
        ...le32(0x02014b50),
        ...le16(20),
        ...le16(20),
        ...le16(flags),
        ...le16(method),
        ...le32(0),
        ...le32(0),
        ...le32(data.length),
        ...le32(data.length),
        ...le16(name.length),
        ...le16(0),
        ...le16(0),
        ...le16(0),
        ...le16(0),
        ...le32(0),
        ...le32(offset),
      ]),
      name,
    );
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const directory = concat(...centrals);
  const comment = opts.comment ?? new Uint8Array(0);
  const gap = opts.gap ?? new Uint8Array(0);
  const end = concat(
    Uint8Array.from([
      ...le32(0x06054b50),
      ...le16(0),
      ...le16(0),
      ...le16(entries.length),
      ...le16(entries.length),
      ...le32(directory.length),
      ...le32(offset),
      ...le16(comment.length),
    ]),
    comment,
  );
  const body = concat(...locals);
  return {
    bytes: concat(body, directory, gap, end),
    directoryOffset: offset,
    directorySize: directory.length,
    endOffset: body.length + directory.length + gap.length,
  };
}

export function setU16(b: Uint8Array, o: number, v: number): void {
  b[o] = v & 0xff;
  b[o + 1] = (v >> 8) & 0xff;
}
export function setU32(b: Uint8Array, o: number, v: number): void {
  setU16(b, o, v & 0xffff);
  setU16(b, o + 2, (v >>> 16) & 0xffff);
}
