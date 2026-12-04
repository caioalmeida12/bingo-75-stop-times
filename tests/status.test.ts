import { describe, expect, test } from "bun:test";
import { emptyCard } from "../src/core/cards";
import { cardCurves, computeLive } from "../src/core/live";
import {
  ballLabel,
  bestWorst,
  cardCells,
  cardStatus,
  finishersOf,
  historyList,
  pendingWinEvents,
  pendingWinners,
  toGo,
} from "../src/core/status";

const REGIMES = ["full_card", "specific_column", "any_column_union"] as const;
const none = (): boolean[] => new Array<boolean>(75).fill(false);
const flags = (nums: readonly number[]): boolean[] => {
  const a = none();
  for (const n of nums) {
    a[n - 1] = true;
  }
  return a;
};
const range = (from: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => from + i);

/** B 1-5, I 16-20, N 31-34, G 46-50, O 61-65 */
const CARD_NUMBERS = [
  ...range(1, 5),
  ...range(16, 5),
  ...range(31, 4),
  ...range(46, 5),
  ...range(61, 5),
];
const card = (): boolean[] => flags(CARD_NUMBERS);

describe("toGo", () => {
  test("cartela cheia soma as faltas e ignora colunas batidas", () => {
    expect(toGo([1, 2, 0, 0, 3], "full_card", "B")).toEqual({
      count: 6,
      cols: [0, 1, 4],
      dead: false,
    });
    expect(toGo([1, 0, 0, 0, 0], "full_card", "B", [true, true, true, true, true]).count).toBe(1);
  });

  test("coluna específica usa só a coluna alvo", () => {
    expect(toGo([1, 2, 0, 0, 3], "specific_column", "I")).toEqual({
      count: 2,
      cols: [1],
      dead: false,
    });
  });

  test("coluna específica já batida deixa a cartela sem chance", () => {
    expect(toGo([1, 2, 0, 0, 3], "specific_column", "I", [false, true]).dead).toBe(true);
  });

  test("qualquer coluna escolhe a menor falta e lista os empates", () => {
    expect(toGo([2, 1, 1, 3, 3], "any_column_union", "B")).toEqual({
      count: 1,
      cols: [1, 2],
      dead: false,
    });
  });

  test("qualquer coluna ignora as batidas; todas batidas = sem chance", () => {
    const r = toGo([2, 1, 1, 3, 3], "any_column_union", "B", [false, true, true, false, false]);
    expect(r).toEqual({ count: 2, cols: [0], dead: false });
    expect(
      toGo([0, 0, 0, 0, 0], "any_column_union", "B", [true, true, true, true, true]).dead,
    ).toBe(true);
  });
});

describe("cardStatus", () => {
  test("cartela cheia: falta 1 pedra aponta qual é", () => {
    const drawn = flags(CARD_NUMBERS.filter((n) => n !== 34));
    const s = cardStatus(card(), drawn, "full_card", "B");
    expect(s.count).toBe(1);
    expect(s.finishers).toEqual([34]);
    expect(s.bingo).toBe(false);
  });

  test("cartela cheia: todos os números sorteados dá bingo", () => {
    const s = cardStatus(card(), flags(CARD_NUMBERS), "full_card", "B");
    expect(s.bingo).toBe(true);
    expect(s.finishers).toEqual([]);
  });

  test("qualquer coluna: coluna completa dá bingo e informa a letra", () => {
    const s = cardStatus(card(), flags(range(1, 5)), "any_column_union", "B");
    expect(s.bingo).toBe(true);
    expect(s.hitCols).toEqual(["B"]);
  });

  test("qualquer coluna: marcar a coluna como batida tira o bingo", () => {
    const mask = [true, false, false, false, false];
    const s = cardStatus(card(), flags(range(1, 5)), "any_column_union", "B", mask);
    expect(s.bingo).toBe(false);
    expect(s.count).toBe(4); // a coluna N só precisa de 4
  });

  test("qualquer coluna: duas colunas faltando 1 mostram as duas pedras", () => {
    const s = cardStatus(card(), flags([1, 2, 3, 4, 16, 17, 18, 19]), "any_column_union", "B");
    expect(s.finishers).toEqual([5, 20]);
  });

  test("coluna específica: bate só na coluna alvo", () => {
    const s = cardStatus(card(), flags(range(16, 5)), "specific_column", "I");
    expect(s.bingo).toBe(true);
    expect(s.hitCols).toEqual(["I"]);
    expect(cardStatus(card(), flags(range(16, 5)), "specific_column", "B").bingo).toBe(false);
  });

  test("sem bolas, nada de bingo nem de alerta", () => {
    for (const regime of REGIMES) {
      const s = cardStatus(card(), none(), regime, "B");
      expect(s.bingo).toBe(false);
      expect(s.finishers).toEqual([]);
    }
  });
});

describe("destaques e conferência", () => {
  test("finishersOf junta as pedras de várias cartelas sem repetir", () => {
    const base = { need: [], count: 1, dead: false, bingo: false, missing: [], hitCols: [] };
    const list = [
      { ...base, finishers: [34, 7] },
      { ...base, finishers: [7, 50] },
    ];
    expect(finishersOf(list)).toEqual([7, 34, 50]);
  });

  test("pendingWinners separa pendentes e remove conferências obsoletas", () => {
    const statuses = [
      { index: 0, status: { bingo: true } },
      { index: 1, status: { bingo: false } },
      { index: 2, status: { bingo: true } },
    ];
    expect(pendingWinners(statuses, [0, 1])).toEqual({ pending: [2], acked: [0] });
    expect(pendingWinners(statuses, [])).toEqual({ pending: [0, 2], acked: [] });
  });
});

describe("histórico", () => {
  test("rótulos com a letra da coluna", () => {
    expect(ballLabel(1)).toBe("B1");
    expect(ballLabel(15)).toBe("B15");
    expect(ballLabel(16)).toBe("I16");
    expect(ballLabel(45)).toBe("N45");
    expect(ballLabel(75)).toBe("O75");
  });

  test("mais recente primeiro", () => {
    expect(historyList([0, 15, 74])).toEqual(["O75", "I16", "B1"]);
    expect(historyList([])).toEqual([]);
  });
});

describe("melhor e pior cartela", () => {
  test("escolhe extremos separadamente", () => {
    const r = bestWorst([
      { index: 0, p: 0.2 },
      { index: 1, p: 0.5 },
      { index: 2, p: 0.1 },
    ]);
    expect(r?.best.index).toBe(1);
    expect(r?.worst.index).toBe(2);
  });

  test("lista vazia e cartela única", () => {
    expect(bestWorst([])).toBeNull();
    const one = bestWorst([{ index: 3, p: 0.4 }]);
    expect(one?.best.index).toBe(3);
    expect(one?.worst.index).toBe(3);
  });

  test("uma cartela melhor tem chance maior que uma pior", () => {
    const drawn = flags([1, 2, 3, 4]);
    const near = card();
    const far = flags([
      6, 7, 8, 9, 10, 21, 22, 23, 24, 25, 36, 37, 38, 39, 51, 52, 53, 54, 55, 66, 67, 68, 69, 70,
    ]);
    const curves = cardCurves(drawn, [near, far], [[], []], "specific_column", "B");
    expect(curves[0]?.[3] ?? 0).toBeGreaterThan(curves[1]?.[3] ?? 1);
  });
});

describe("curva por cartela", () => {
  test("bate com o cálculo geral para uma cartela, com e sem coluna batida", () => {
    const drawn = flags([1, 2, 3, 16, 17, 31, 46, 61, 62]);
    for (const regime of REGIMES) {
      for (const mask of [[], [true, false, false, false, false]]) {
        const a = cardCurves(drawn, [card()], [mask], regime, "B")[0] ?? [];
        const b = computeLive(drawn, [card()], regime, "B", 0, 0, [mask]).winWithin;
        expect(a.length).toBe(b.length);
        for (const m of [0, 1, 5, 20, 40, b.length - 1]) {
          expect(a[m] ?? -1).toBeCloseTo(b[m] ?? -2, 10);
        }
      }
    }
  });

  test("coluna específica batida: chance zero", () => {
    const curve =
      cardCurves(
        none(),
        [card()],
        [[true, false, false, false, false]],
        "specific_column",
        "B",
      )[0] ?? [];
    expect(Math.max(...curve)).toBe(0);
  });

  test("cartelas iguais compartilham o resultado", () => {
    const curves = cardCurves(none(), [card(), card()], [[], []], "full_card", "B");
    expect(curves[0]).toEqual(curves[1]);
  });
});

describe("cartela desenhada", () => {
  const grid = () => {
    const g = emptyCard();
    for (let c = 0; c < 5; c += 1) {
      let k = 0;
      for (let r = 0; r < 5; r += 1) {
        if (c === 2 && r === 2) {
          continue;
        }
        const col = g[c];
        if (col) {
          col[r] = String(c * 15 + 1 + k);
        }
        k += 1;
      }
    }
    return g;
  };

  test("centro é a casa livre e sorteados ficam marcados", () => {
    const cells = cardCells(grid(), flags([1]), new Set());
    expect(cells[2]?.[2]).toEqual({ n: null, state: "free" });
    expect(cells[0]?.[0]).toEqual({ n: 1, state: "drawn" });
    expect(cells[1]?.[0]).toEqual({ n: 2, state: "open" });
  });

  test("a pedra que falta fica em destaque", () => {
    const cells = cardCells(grid(), none(), new Set([2]));
    expect(cells[1]?.[0]).toEqual({ n: 2, state: "last" });
  });

  test("célula vazia ou inválida não quebra", () => {
    const g = emptyCard();
    const col = g[0];
    if (col) {
      col[0] = "abc";
    }
    const cells = cardCells(g, none(), new Set());
    expect(cells[0]?.[0]).toEqual({ n: null, state: "open" });
    expect(cells[4]?.[4]).toEqual({ n: null, state: "open" });
  });
});

describe("pendingWinEvents", () => {
  test("notifica letra batida e ignora letras já cortadas globalmente", () => {
    const st = [{ index: 0, status: { need: [0, 3, 2, 0, 4] } }];
    const r1 = pendingWinEvents(st, [false, false, false, false, false], []);
    expect(r1.events).toEqual([
      { index: 0, fullCard: false, cols: [0, 3], keys: ["col:0:0", "col:0:3"] },
    ]);

    const r2 = pendingWinEvents(st, [true, false, false, false, false], []);
    expect(r2.events).toEqual([{ index: 0, fullCard: false, cols: [3], keys: ["col:0:3"] }]);
  });

  test("notifica cartela cheia e limpa confirmações quando bola é desfeita", () => {
    const full = [{ index: 2, status: { need: [0, 0, 0, 0, 0] } }];
    const r1 = pendingWinEvents(full, [true, true, true, true, true], []);
    expect(r1.events).toEqual([{ index: 2, fullCard: true, cols: [], keys: ["full:2"] }]);

    const rAcked = pendingWinEvents(full, [true, true, true, true, true], ["full:2"]);
    expect(rAcked.events).toEqual([]);
    expect(rAcked.acked).toEqual(["full:2"]);

    const undone = [{ index: 2, status: { need: [1, 0, 0, 0, 0] } }];
    const rUndone = pendingWinEvents(undone, [true, true, true, true, true], ["full:2"]);
    expect(rUndone.acked).toEqual([]);
  });
});
