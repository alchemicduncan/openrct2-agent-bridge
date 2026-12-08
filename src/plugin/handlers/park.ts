import {
  ExpenditureTypes,
  MarketingCampaignCode,
  type MarketingCampaignName,
  ParkParameterCode,
  ResearchCategoryBit,
  type ResearchCategoryName,
  RIDE_TYPE_CATALOG,
  tileToWorld,
} from "../../protocol/constants.js";
import { JsonRpcErrorCode } from "../../protocol/jsonrpc.js";
import type {
  FinancesResult,
  ObjectiveCoasterStatus,
  ObjectiveProgressResult,
  ParkSummaryResult,
  ResearchItemInfo,
  ResearchResult,
} from "../../protocol/methods.js";
import { BridgeRpcError, type BridgeState } from "../config.js";
import { getGameDateInfo } from "../events.js";
import { executeActionAsync, requireBoolean, requireNumber, requireString } from "../helpers.js";

function mapResearchItem(item: ResearchItem): ResearchItemInfo {
  if (item.type === "ride") {
    let name: string | undefined;
    try {
      const obj = objectManager.getObject("ride", item.object);
      name = obj?.name;
    } catch {
      // ignore unloaded object
    }
    return {
      type: item.type,
      category: item.category,
      object_index: item.object,
      ride_type: item.rideType,
      name,
    };
  }
  let name: string | undefined;
  try {
    const obj = objectManager.getObject("scenery_group", item.object);
    name = obj?.name;
  } catch {
    // ignore
  }
  return {
    type: item.type,
    category: item.category,
    object_index: item.object,
    name,
  };
}

function safeMonthlyNet(expType: ExpenditureType): number {
  try {
    const arr = park.getMonthlyExpenditure(expType);
    if (!arr || arr.length === 0) return 0;
    // Use current month if non-zero, otherwise most recent completed month
    return Math.abs(arr[0]) > 0 ? arr[0] : (arr[1] ?? 0);
  } catch {
    return 0;
  }
}

export function buildObjectiveProgress(): ObjectiveProgressResult {
  const obj = scenario.objective;
  const objType = obj.type;
  const status = scenario.status;
  const rating = park.rating;
  const monthsElapsed = date.monthsElapsed;

  const hasDeadline = objType === "guestsBy" || objType === "parkValueBy";
  const deadlineYear = hasDeadline ? obj.year : null;
  const monthsRemaining = hasDeadline ? Math.max(0, obj.year * 8 - monthsElapsed) : null;

  let urgency: ObjectiveProgressResult["urgency"] = "none";
  if (status === "completed") urgency = "completed";
  else if (status === "failed") urgency = "failed";
  else if (monthsRemaining !== null) {
    if (monthsRemaining === 0) urgency = "overdue";
    else if (monthsRemaining <= 3) urgency = "urgent";
    else if (monthsRemaining <= 8) urgency = "approaching";
    else urgency = "plenty";
  }

  let currentValue = 0;
  let targetValue = 1;
  let minRequiredRating: number | null = null;
  let summary = "";
  const recommended: string[] = [];
  let qualifyingCoasters: ObjectiveCoasterStatus[] | undefined;
  let nonQualifyingCoasters: ObjectiveCoasterStatus[] | undefined;
  let softCapGap: number | undefined;
  let loanRepaid: boolean | undefined;

  const evaluateCoasters = (minExc: number, minLen: number) => {
    const q: ObjectiveCoasterStatus[] = [];
    const nq: ObjectiveCoasterStatus[] = [];
    for (const r of map.rides) {
      const meta = RIDE_TYPE_CATALOG[r.type];
      if (!meta || meta.category !== "rollercoaster") continue;
      const reasons: string[] = [];
      if (r.status !== "open") reasons.push(`status=${r.status}`);
      if (r.excitement < 0) reasons.push("unrated");
      else if (r.excitement < minExc) reasons.push(`excitement ${r.excitement} < ${minExc}`);
      if (minLen > 0 && r.rideLength < minLen) reasons.push(`length ${r.rideLength}m < ${minLen}m`);
      const entry: ObjectiveCoasterStatus = {
        ride_id: r.id,
        name: r.name,
        status: r.status,
        excitement: r.excitement,
        length: r.rideLength,
        qualifies: reasons.length === 0,
        reason: reasons.length > 0 ? reasons.join(", ") : undefined,
      };
      if (entry.qualifies) q.push(entry);
      else nq.push(entry);
    }
    qualifyingCoasters = q;
    nonQualifyingCoasters = nq;
    return { q, nq };
  };

  switch (objType) {
    case "guestsBy": {
      currentValue = park.guests;
      targetValue = obj.guests;
      minRequiredRating = 600;
      softCapGap = Math.max(0, targetValue - park.suggestedGuestMaximum);
      summary = `Have ${targetValue} guests by end of Oct Year ${obj.year} with Park Rating >= 600 (currently ${currentValue}/${targetValue} guests, rating ${rating}, ${monthsRemaining} months left).`;
      if (rating < 650) {
        recommended.push(
          `URGENT: Park rating is ${rating} (need >= 600). Check get_guest_summary & audit_park_hygiene to fix litter, lost guests, or queues immediately!`
        );
      }
      if (softCapGap > 0) {
        recommended.push(
          `Soft guest cap (${park.suggestedGuestMaximum}) is ${softCapGap} below target (${targetValue}): build more distinct open rides & coasters (+35 flat / +70 coaster soft cap each).`
        );
      }
      if (monthsRemaining !== null && monthsRemaining <= 6 && currentValue < targetValue) {
        recommended.push(
          "Final stretch! Launch simultaneous marketing campaigns (`park_advert` + `half_price_park_entry` or `free_ride`) via start_marketing to surge guest count past target!"
        );
      }
      break;
    }
    case "guestsAndRating": {
      currentValue = park.guests;
      targetValue = obj.guests;
      minRequiredRating = 700;
      softCapGap = Math.max(0, targetValue - park.suggestedGuestMaximum);
      summary = `Reach ${targetValue} guests WITHOUT letting Park Rating drop below 700 at any time (currently ${currentValue}/${targetValue} guests, rating ${rating}).`;
      if (rating < 750) {
        recommended.push(
          `CRITICAL: Park rating is ${rating} — NEVER let it dip below 700 or the scenario fails! Fix any litter, lost guests, or breakdowns immediately.`
        );
      }
      if (softCapGap > 0) {
        recommended.push(
          `Expand ride variety to raise soft guest cap (${park.suggestedGuestMaximum} -> ${targetValue}) and run park marketing campaigns.`
        );
      }
      break;
    }
    case "parkValueBy": {
      currentValue = park.value;
      targetValue = obj.parkValue;
      summary = `Reach Park Value $${(targetValue / 10).toFixed(0)} by end of Oct Year ${obj.year} (currently $${(currentValue / 10).toFixed(0)} / $${(targetValue / 10).toFixed(0)}, ${monthsRemaining} months left).`;
      if (currentValue < targetValue) {
        recommended.push(
          "Build fresh high-excitement coasters (pre-built or custom) — new coasters contribute maximum Park Value while older rides depreciate."
        );
      }
      if (monthsRemaining !== null && monthsRemaining <= 6 && currentValue < targetValue) {
        recommended.push(
          "Final sprint: invest available cash/loan into 1-2 fresh high-excitement coasters before October!"
        );
      }
      break;
    }
    case "repayLoanAndParkValue": {
      currentValue = park.value;
      targetValue = obj.parkValue;
      loanRepaid = park.bankLoan === 0;
      summary = `Repay loan ($${(park.bankLoan / 10).toFixed(0)} remaining) AND reach Park Value $${(targetValue / 10).toFixed(0)} (currently $${(currentValue / 10).toFixed(0)}).`;
      if (currentValue < targetValue) {
        recommended.push("Build profitable high-excitement rides/coasters to boost Park Value and cash flow.");
      }
      if (!loanRepaid) {
        recommended.push(
          `Repay remaining bank loan ($${(park.bankLoan / 10).toFixed(0)}) via set_loan(0) once cash reserves allow.`
        );
      }
      break;
    }
    case "monthlyRideIncome": {
      const rideIncome = Math.abs(safeMonthlyNet("park_ride_tickets"));
      currentValue = rideIncome;
      targetValue = obj.monthlyIncome;
      summary = `Achieve monthly ride ticket income of $${(targetValue / 10).toFixed(0)} (recent: $${(currentValue / 10).toFixed(0)}).`;
      if (currentValue < targetValue) {
        recommended.push(
          "Build high-capacity, high-excitement rides (multi-train coasters, Go-Karts in Race Mode, Log Flume), optimize dispatch flags, charge near excitement ceiling, and market the park for full queues!"
        );
      }
      break;
    }
    case "monthlyFoodIncome": {
      const foodProfit =
        Math.abs(safeMonthlyNet("food_drink_sales")) +
        Math.abs(safeMonthlyNet("shop_sales")) -
        Math.abs(safeMonthlyNet("food_drink_stock")) -
        Math.abs(safeMonthlyNet("shop_stock"));
      currentValue = Math.max(0, foodProfit);
      targetValue = obj.monthlyIncome;
      summary = `Achieve monthly food/merchandise profit of $${(targetValue / 10).toFixed(0)} (recent: $${(currentValue / 10).toFixed(0)}).`;
      if (currentValue < targetValue) {
        recommended.push(
          "Grow guest count and place varied food, drink, souvenir, and Info Kiosk stalls across every busy zone with healthy markups."
        );
      }
      break;
    }
    case "10Rollercoasters": {
      const minExc = obj.excitement > 0 ? obj.excitement : 600;
      const { q, nq } = evaluateCoasters(minExc, 0);
      currentValue = q.length;
      targetValue = 10;
      summary = `Build 10 different roller coasters with Excitement >= ${(minExc / 100).toFixed(2)} (currently ${q.length}/10 qualifying).`;
      if (nq.length > 0) {
        recommended.push(
          `Fix or decorate ${nq.length} non-qualifying coaster(s): ${nq
            .slice(0, 3)
            .map((c) => `${c.name} (${c.reason})`)
            .join("; ")}.`
        );
      }
      if (q.length < 10) {
        recommended.push(
          `Build ${10 - q.length} more distinct roller coasters with Excitement >= ${(minExc / 100).toFixed(2)} (use list_prebuilt_track_designs(min_excitement=${minExc}, affordable_only=true) or custom coasters + decorate_ride!).`
        );
      }
      break;
    }
    case "10RollercoastersLength": {
      const minExc = obj.excitement > 0 ? obj.excitement : 700;
      const minLen = obj.length;
      const { q, nq } = evaluateCoasters(minExc, minLen);
      currentValue = q.length;
      targetValue = 10;
      summary = `Build 10 roller coasters with Length >= ${minLen}m and Excitement >= ${(minExc / 100).toFixed(2)} (currently ${q.length}/10 qualifying).`;
      if (nq.length > 0) {
        recommended.push(
          `Fix or replace ${nq.length} non-qualifying coaster(s): ${nq
            .slice(0, 3)
            .map((c) => `${c.name} (${c.reason})`)
            .join("; ")}.`
        );
      }
      if (q.length < 10) {
        recommended.push(
          `Build ${10 - q.length} more long high-excitement coasters (>= ${minLen}m, Excitement >= ${(minExc / 100).toFixed(2)}).`
        );
      }
      break;
    }
    case "finish5Rollercoasters": {
      const minExc = obj.excitement > 0 ? obj.excitement : 600;
      const { q, nq } = evaluateCoasters(minExc, 0);
      currentValue = q.length;
      targetValue = 5;
      summary = `Finish 5 roller coasters with Excitement >= ${(minExc / 100).toFixed(2)} (currently ${q.length}/5 qualifying).`;
      if (nq.length > 0) {
        recommended.push(
          `Complete/open existing coasters: ${nq
            .slice(0, 3)
            .map((c) => `${c.name} (${c.reason})`)
            .join("; ")}.`
        );
      }
      break;
    }
    case "buildTheBest": {
      const { q } = evaluateCoasters(1, 0);
      const best = q.reduce((max, c) => (c.excitement > max ? c.excitement : max), 0);
      currentValue = best;
      targetValue = Math.max(800, best);
      summary = `Build the best ride you can! Current top coaster Excitement: ${(best / 100).toFixed(2)}.`;
      recommended.push(
        "Design a flagship themed coaster with loops/helices/steep drops, multi-train block sections, and lush surrounding scenery."
      );
      break;
    }
    case "haveFun":
    default: {
      currentValue = rating;
      targetValue = 900;
      summary = `Sandbox / Have Fun objective — focus on themed lands, varied coasters, high guest happiness, and 900+ Park Rating (currently ${rating}).`;
      recommended.push(
        "Expand into distinct themed areas leveraging existing terrain, keep hygiene spotless, and maintain 900+ Park Rating."
      );
      break;
    }
  }

  const remaining = Math.max(0, targetValue - currentValue);
  let pct = targetValue > 0 ? Math.min(100, Math.round((currentValue / targetValue) * 100)) : 100;
  if (objType === "repayLoanAndParkValue" && !loanRepaid) {
    pct = Math.min(pct, 90);
  }
  const ratingOk = minRequiredRating === null ? rating >= 700 : rating >= minRequiredRating;
  const ratingHealth: ObjectiveProgressResult["park_rating_health"] =
    rating >= 850 ? "excellent" : rating >= 750 ? "good" : rating >= 650 ? "warning" : "critical";

  // Universal Park Rating guard (applies to EVERY scenario — high rating multiplies guest spawns & prevents failure!)
  if (rating < 750 && status === "inProgress") {
    recommended.unshift(
      `PARK RATING ${ratingHealth.toUpperCase()} (${rating}/999, target 800+): Pause new builds and immediately check get_guest_summary() + audit_park_hygiene() to fix trapped/lost guests, litter/vomit, broken rides, vandalized paths, or unhappy guests!`
    );
  } else if (rating < 850 && status === "inProgress") {
    recommended.push(
      `Park rating is ${rating}/999 — keep pushing toward 850–999 (spotless paths, zero lost guests, happy guests, fast queues, and active Entertainers/Handymen/Mechanics).`
    );
  }

  const warningDays = scenario.parkRatingWarningDays ?? 0;
  if (warningDays > 0 && status === "inProgress") {
    recommended.unshift(
      `PARK CLOSURE COUNTDOWN ACTIVE (${warningDays}/29 warning days below 700 rating)! Raise Park Rating >= 700 IMMEDIATELY or the park will be forcibly closed!`
    );
  }
  if (status === "completed") {
    recommended.length = 0;
    recommended.push(
      "Scenario objective COMPLETED! Keep Park Rating 850–999 while expanding themed areas and refining rides."
    );
  }

  return {
    scenario_name: scenario.name,
    scenario_status: status,
    objective_type: objType,
    summary,
    current_value: currentValue,
    target_value: targetValue,
    remaining,
    percent_complete: pct,
    has_deadline: hasDeadline,
    deadline_year: deadlineYear,
    months_remaining: monthsRemaining,
    urgency,
    park_rating: rating,
    park_rating_health: ratingHealth,
    park_rating_warning_days: warningDays,
    min_required_rating: minRequiredRating,
    rating_ok: ratingOk,
    suggested_guest_maximum: softCapGap !== undefined ? park.suggestedGuestMaximum : undefined,
    soft_cap_gap: softCapGap,
    bank_loan: loanRepaid !== undefined ? park.bankLoan : undefined,
    loan_repaid: loanRepaid,
    qualifying_coasters: qualifyingCoasters,
    non_qualifying_coasters: nonQualifyingCoasters,
    recommended_actions: recommended,
  };
}

export function buildParkSummary(): ParkSummaryResult {
  const messages = (park.messages ?? []).slice(0, 15).map((m) => ({
    type: m.type,
    text: m.text,
    month: m.month,
    day: m.day,
    tick_count: m.tickCount,
    is_archived: m.isArchived,
  }));

  const staffCount = map.getAllEntities("staff").length;
  const objectiveProgress = buildObjectiveProgress();

  return {
    park_name: park.name,
    scenario_name: scenario.name,
    scenario_details: scenario.details,
    scenario_status: scenario.status,
    objective: {
      type: scenario.objective.type,
      guests: scenario.objective.guests,
      year: scenario.objective.year,
      length: scenario.objective.length,
      excitement: scenario.objective.excitement,
      park_value: scenario.objective.parkValue,
      monthly_income: scenario.objective.monthlyIncome,
    },
    objective_progress: objectiveProgress,
    date: getGameDateInfo(),
    cash: park.cash,
    bank_loan: park.bankLoan,
    max_bank_loan: park.maxBankLoan,
    park_rating: park.rating,
    guests: park.guests,
    suggested_guest_maximum: park.suggestedGuestMaximum,
    entrance_fee: park.entranceFee,
    park_value: park.value,
    company_value: park.companyValue,
    park_size: park.parkSize,
    is_open: park.getFlag("open"),
    no_money: park.getFlag("noMoney"),
    free_park_entry: park.getFlag("freeParkEntry"),
    unlock_all_prices: park.getFlag("unlockAllPrices"),
    num_rides: map.numRides,
    num_staff: staffCount,
    weather: {
      current: climate.current.weather,
      temperature: climate.current.temperature,
      next: climate.future.weather,
      next_temperature: climate.future.temperature,
    },
    recent_messages: messages,
  };
}

export function createParkHandlers(state: BridgeState) {
  return {
    get_park_summary(): ParkSummaryResult {
      state.requireReadable();
      return buildParkSummary();
    },

    get_objective_progress(): ObjectiveProgressResult {
      state.requireReadable();
      return buildObjectiveProgress();
    },

    get_finances(): FinancesResult {
      state.requireReadable();
      const monthly_expenditure: Record<string, number[]> = {};
      for (const expType of ExpenditureTypes) {
        try {
          monthly_expenditure[expType] = park.getMonthlyExpenditure(expType);
        } catch {
          monthly_expenditure[expType] = [];
        }
      }
      return {
        cash: park.cash,
        bank_loan: park.bankLoan,
        max_bank_loan: park.maxBankLoan,
        park_value: park.value,
        company_value: park.companyValue,
        total_admissions: park.totalAdmissions,
        total_income_from_admissions: park.totalIncomeFromAdmissions,
        monthly_expenditure,
      };
    },

    get_research(): ResearchResult {
      state.requireReadable();
      const r = park.research;
      const invented = r.inventedItems.map(mapResearchItem);
      const uninvented = r.uninventedItems.map(mapResearchItem);
      return {
        funding: r.funding,
        priorities: r.priorities.slice(),
        stage: r.stage,
        progress: r.progress,
        expected_month: r.expectedMonth,
        expected_day: r.expectedDay,
        last_researched_item: r.lastResearchedItem ? mapResearchItem(r.lastResearchedItem) : null,
        expected_item: r.expectedItem ? mapResearchItem(r.expectedItem) : null,
        invented_count: invented.length,
        uninvented_count: uninvented.length,
        invented_items: invented,
        uninvented_items: uninvented,
      };
    },

    async set_park_open(params: Record<string, unknown>) {
      state.requireWritable();
      const open = requireBoolean(params, "open");
      const outcome = await executeActionAsync("parksetparameter", {
        parameter: open ? ParkParameterCode.open : ParkParameterCode.close,
        value: 0,
      });
      state.recordActivity({
        method: "set_park_open",
        summary: open ? "Opened park" : "Closed park",
        ok: outcome.ok,
      });
      return outcome;
    },

    async set_entrance_fee(params: Record<string, unknown>) {
      state.requireWritable();
      const fee = Math.trunc(requireNumber(params, "fee"));
      const outcome = await executeActionAsync("parksetentrancefee", { value: fee });
      state.recordActivity({
        method: "set_entrance_fee",
        summary: `Entrance fee -> ${fee}`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async set_loan(params: Record<string, unknown>) {
      state.requireWritable();
      const amount = Math.trunc(requireNumber(params, "amount"));
      const outcome = await executeActionAsync("parksetloan", { value: amount });
      state.recordActivity({
        method: "set_loan",
        summary: `Loan -> ${amount}`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async set_research(params: Record<string, unknown>) {
      state.requireWritable();
      const funding = Math.trunc(requireNumber(params, "funding"));
      const rawPriorities = params.priorities;
      if (!Array.isArray(rawPriorities)) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, "'priorities' must be an array of category names");
      }
      let priorityMask = 0;
      for (const p of rawPriorities) {
        const bit = ResearchCategoryBit[p as ResearchCategoryName];
        if (!bit) {
          throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Unknown research category: '${String(p)}'`);
        }
        priorityMask |= bit;
      }
      const outcome = await executeActionAsync("parksetresearchfunding", {
        priorities: priorityMask,
        fundingAmount: funding,
      });
      state.recordActivity({
        method: "set_research",
        summary: `Funding=${funding} [${rawPriorities.join(",")}]`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async start_marketing(params: Record<string, unknown>) {
      state.requireWritable();
      const campaignType = requireString(params, "campaign_type") as MarketingCampaignName;
      const code = MarketingCampaignCode[campaignType];
      if (code === undefined) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Unknown marketing campaign_type: '${campaignType}'`);
      }
      const item = typeof params.item === "number" ? Math.trunc(params.item) : 0;
      const durationWeeks = Math.trunc(requireNumber(params, "duration_weeks"));
      const outcome = await executeActionAsync("parkmarketing", {
        type: code,
        item,
        duration: durationWeeks,
      });
      state.recordActivity({
        method: "start_marketing",
        summary: `${campaignType} (${durationWeeks}w)`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async buy_land(params: Record<string, unknown>) {
      state.requireWritable();
      const x1 = Math.trunc(requireNumber(params, "x1"));
      const y1 = Math.trunc(requireNumber(params, "y1"));
      const x2 = Math.trunc(requireNumber(params, "x2"));
      const y2 = Math.trunc(requireNumber(params, "y2"));
      const w1 = tileToWorld(Math.min(x1, x2), Math.min(y1, y2));
      const w2 = tileToWorld(Math.max(x1, x2), Math.max(y1, y2));
      const outcome = await executeActionAsync("landbuyrights", {
        x1: w1.x,
        y1: w1.y,
        x2: w2.x,
        y2: w2.y,
        setting: 0, // buy land
      });
      state.recordActivity({
        method: "buy_land",
        summary: `Buy land (${x1},${y1})-(${x2},${y2})`,
        ok: outcome.ok,
        tile_x: Math.floor((x1 + x2) / 2),
        tile_y: Math.floor((y1 + y2) / 2),
      });
      return outcome;
    },

    async set_park_name(params: Record<string, unknown>) {
      state.requireWritable();
      const name = typeof params.name === "string" ? params.name.trim() : "";
      if (!name) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, "Parameter 'name' must be a non-empty string");
      }
      const outcome = await executeActionAsync("parksetname", { name });
      state.recordActivity({
        method: "set_park_name",
        summary: `Park named '${name}'`,
        ok: outcome.ok,
      });
      return outcome;
    },

    async buy_construction_rights(params: Record<string, unknown>) {
      state.requireWritable();
      const x1 = Math.trunc(requireNumber(params, "x1"));
      const y1 = Math.trunc(requireNumber(params, "y1"));
      const x2 = Math.trunc(requireNumber(params, "x2"));
      const y2 = Math.trunc(requireNumber(params, "y2"));
      const w1 = tileToWorld(Math.min(x1, x2), Math.min(y1, y2));
      const w2 = tileToWorld(Math.max(x1, x2), Math.max(y1, y2));
      const outcome = await executeActionAsync("landbuyrights", {
        x1: w1.x,
        y1: w1.y,
        x2: w2.x,
        y2: w2.y,
        setting: 1, // buy construction rights
      });
      state.recordActivity({
        method: "buy_construction_rights",
        summary: `Buy construction rights (${x1},${y1})-(${x2},${y2})`,
        ok: outcome.ok,
        tile_x: Math.floor((x1 + x2) / 2),
        tile_y: Math.floor((y1 + y2) / 2),
      });
      return outcome;
    },
  };
}
