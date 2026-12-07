import { worldToTile } from "../../protocol/constants.js";
import type { GuestInfo, GuestSummaryResult } from "../../protocol/methods.js";
import type { BridgeState } from "../config.js";
import { clamp } from "../helpers.js";

export function createGuestHandlers(state: BridgeState) {
  return {
    get_guest_summary(): GuestSummaryResult {
      state.requireReadable();
      const allGuests = map.getAllEntities("guest");
      const litterCount = map.getAllEntities("litter").length;
      const inPark = allGuests.filter((g) => g.isInPark);
      const n = inPark.length;

      let sumHappy = 0;
      let sumEnergy = 0;
      let sumHunger = 0;
      let sumThirst = 0;
      let sumNausea = 0;
      let sumToilet = 0;
      let sumCash = 0;
      let lostCount = 0;

      const thoughtCounts: Record<string, { type: string; text: string; count: number }> = {};

      for (let i = 0; i < n; i++) {
        const g = inPark[i];
        sumHappy += g.happiness;
        sumEnergy += g.energy;
        sumHunger += g.hunger;
        sumThirst += g.thirst;
        sumNausea += g.nausea;
        sumToilet += g.toilet;
        sumCash += g.cash;
        if (g.isLost) lostCount++;

        const thoughts = g.thoughts;
        if (thoughts && thoughts.length > 0) {
          // Only tally top 2 freshest thoughts per guest so histogram reflects current sentiment
          const maxThoughts = Math.min(2, thoughts.length);
          for (let j = 0; j < maxThoughts; j++) {
            const t = thoughts[j];
            if (t.freshness > 5) continue;
            const key = `${t.type}:${t.item}`;
            const existing = thoughtCounts[key];
            if (existing) {
              existing.count++;
            } else {
              thoughtCounts[key] = {
                type: t.type,
                text: t.toString(),
                count: 1,
              };
            }
          }
        }
      }

      const topThoughts = Object.values(thoughtCounts)
        .sort((a, b) => b.count - a.count)
        .slice(0, 15)
        .map((t) => ({
          type: t.type,
          text: t.text,
          count: t.count,
          percentage: n > 0 ? Math.round((t.count / n) * 1000) / 10 : 0,
        }));

      const denom = n > 0 ? n : 1;
      return {
        total_guests: allGuests.length,
        in_park_guests: n,
        lost_guests: lostCount,
        litter_count: litterCount,
        averages: {
          happiness: Math.round((sumHappy / denom) * 10) / 10,
          energy: Math.round((sumEnergy / denom) * 10) / 10,
          hunger: Math.round((sumHunger / denom) * 10) / 10,
          thirst: Math.round((sumThirst / denom) * 10) / 10,
          nausea: Math.round((sumNausea / denom) * 10) / 10,
          toilet: Math.round((sumToilet / denom) * 10) / 10,
          cash: Math.round((sumCash / denom) * 10) / 10,
        },
        top_thoughts: topThoughts,
      };
    },

    list_guests(params: Record<string, unknown>): { total_matched: number; guests: GuestInfo[] } {
      state.requireReadable();
      const filter = typeof params.filter === "string" ? params.filter : "all";
      const limit = clamp(typeof params.limit === "number" ? Math.trunc(params.limit) : 25, 1, 100);
      const offset = Math.max(0, typeof params.offset === "number" ? Math.trunc(params.offset) : 0);

      const inPark = map.getAllEntities("guest").filter((g) => g.isInPark);
      const matched = inPark.filter((g) => {
        if (filter === "lost") return g.isLost;
        if (filter === "hungry") return g.hunger < 64;
        if (filter === "thirsty") return g.thirst < 64;
        if (filter === "nauseous") return g.nausea > 128;
        if (filter === "unhappy") return g.happiness < 96;
        return true;
      });

      const slice = matched.slice(offset, offset + limit).map((g) => {
        const tile = worldToTile(g.x, g.y);
        return {
          id: g.id ?? -1,
          name: g.name,
          tile_x: tile.tile_x,
          tile_y: tile.tile_y,
          z: g.z,
          happiness: g.happiness,
          energy: g.energy,
          hunger: g.hunger,
          thirst: g.thirst,
          nausea: g.nausea,
          toilet: g.toilet,
          cash: g.cash,
          is_lost: g.isLost,
          thoughts: (g.thoughts ?? []).slice(0, 3).map((t) => t.toString()),
        };
      });

      return { total_matched: matched.length, guests: slice };
    },
  };
}
