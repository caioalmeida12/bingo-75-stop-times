import { COLUMNS } from "./bingo";

/** grid[coluna][linha], 5x5. A linha 2 da coluna N é a casa livre e não é usada. */
export type CardGrid = string[][];

export function emptyCard(): CardGrid {
  return Array.from({ length: 5 }, () => new Array<string>(5).fill(""));
}

export interface ParsedCard {
  /** números válidos digitados */
  numbers: number[];
  /** true quando os 24 números estão preenchidos e válidos */
  complete: boolean;
  error: string | null;
  /** cellErrors[coluna][linha] */
  cellErrors: boolean[][];
}

export function parseCard(grid: readonly (readonly string[])[]): ParsedCard {
  const numbers: number[] = [];
  const seen = new Set<number>();
  const cellErrors = Array.from({ length: 5 }, () => new Array<boolean>(5).fill(false));
  let error: string | null = null;

  for (let c = 0; c < 5; c += 1) {
    for (let r = 0; r < 5; r += 1) {
      if (c === 2 && r === 2) {
        continue;
      }
      const raw = (grid[c]?.[r] ?? "").trim();
      if (raw === "") {
        continue;
      }
      const n = Number(raw);
      const lo = c * 15 + 1;
      const hi = c * 15 + 15;
      const row = cellErrors[c];
      if (!Number.isInteger(n) || n < lo || n > hi) {
        if (row) {
          row[r] = true;
        }
        if (error === null) {
          error = `Coluna ${COLUMNS[c] ?? ""}: use números de ${lo} a ${hi}.`;
        }
        continue;
      }
      if (seen.has(n)) {
        if (row) {
          row[r] = true;
        }
        if (error === null) {
          error = `O número ${n} está repetido.`;
        }
        continue;
      }
      seen.add(n);
      numbers.push(n);
    }
  }

  return { numbers, complete: error === null && numbers.length === 24, error, cellErrors };
}

/** own[i] = o número i + 1 está na cartela. */
export function ownership(numbers: readonly number[]): boolean[] {
  const own = new Array<boolean>(75).fill(false);
  for (const n of numbers) {
    own[n - 1] = true;
  }
  return own;
}

/** true quando todas as 24 casas editáveis estão vazias (ou só com espaços). */
export function isEmptyCard(grid: readonly (readonly string[])[]): boolean {
  for (let c = 0; c < 5; c += 1) {
    for (let r = 0; r < 5; r += 1) {
      if (c === 2 && r === 2) {
        continue;
      }
      if ((grid[c]?.[r] ?? "").trim() !== "") {
        return false;
      }
    }
  }
  return true;
}

/** Remove cartelas completamente vazias, preservando a ordem das demais. */
export function pruneEmptyCards(grids: readonly CardGrid[]): CardGrid[] {
  return grids.filter((g) => !isEmptyCard(g));
}

/**
 * Assinatura canônica da cartela para evitar duplicatas na câmera contínua.
 * Devolve null se tiver menos de 18 números válidos (evita falso positivo em leitura ruim).
 */
export function cardSignature(grid: readonly (readonly string[])[]): string | null {
  const parsed = parseCard(grid);
  if (parsed.numbers.length < 18) {
    return null;
  }
  return [...parsed.numbers].sort((a, b) => a - b).join(",");
}

/**
 * Detecta se `candidate` é duplicata de alguma cartela já existente (mesma cartela física),
 * tolerando até 4 divergências de leitura OCR (>= 20 números em comum entre 24).
 */
export function isDuplicateCard(
  candidate: readonly (readonly string[])[],
  existing: readonly (readonly (readonly string[])[])[],
): boolean {
  const cand = parseCard(candidate).numbers;
  if (cand.length < 18) {
    return false;
  }
  const threshold = Math.min(20, cand.length);
  for (const other of existing) {
    const otherSet = new Set(parseCard(other).numbers);
    if (otherSet.size < threshold) {
      continue;
    }
    let overlap = 0;
    for (const n of cand) {
      if (otherSet.has(n)) {
        overlap += 1;
      }
    }
    if (overlap >= threshold) {
      return true;
    }
  }
  return false;
}
