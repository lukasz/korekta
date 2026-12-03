// SPDX-License-Identifier: LGPL-2.1-or-later
/** Wczytywanie analizy zdań w formacie wzorca (oracle/Oracle.java, tryb ana) do modelu silnika. */
import { finishToken } from './engine.ts';
import type { SToken } from './engine.ts';

export interface OracleToken { t: string; s: number; ws: boolean; imm: boolean; ign: boolean; r: (string | null)[][] }
export interface OracleSentence { text: string; tokens: OracleToken[] }

export function toTokens(s: OracleSentence): SToken[] {
  return s.tokens.map((t) =>
    finishToken({
      text: t.t,
      start: t.s,
      ws: t.ws,
      immunized: t.imm,
      ignoredBySpeller: t.ign,
      readings: t.r.map((r) => ({ lemma: r[0], pos: r[1], token: r.length > 2 ? (r[2] as string) : t.t })),
    }),
  );
}
