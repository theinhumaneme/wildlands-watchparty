import { AHEAD_GOOD, AHEAD_LOW, BACKUPS, HELP_GROW, HELP_REST, HELPS_MAX } from "../../shared/constants";

/** From whom someone gets the film, best first. Without anyone, it's from the host. */
export type Plan = ReadonlyMap<string, readonly string[]>;

interface Guest {
  /** Whether they pass the film on. Phones don't. */
  canHelp: boolean;
  /** Whether they want the film straight from the host. */
  wantsHost: boolean;
  /** How many others they pass it on to, at most. It goes up while that works. */
  slots: number;
  changedAt: number;
  restsUntil: number;
  /** Since when they've had too little loaded, and whether they had enough before that, from the same source. */
  lowSince: number | null;
  wasGood: boolean;
  ahead: number;
  /** How long a piece takes from each guest they've tried, in milliseconds. */
  paces: ReadonlyMap<string, number>;
}

/**
 * How long someone may have too little loaded before their helper is asked to do less, in milliseconds. Someone who has
 * just joined needs a while to get going, which is nobody's fault.
 */
const LOW_LIMIT = 8000;
const START_LIMIT = 20_000;
const USUAL_PACE = 200;
/** What it costs to be one step further from the host, in the same unit as a pace. */
const STEP_COST = 150;

/** How many copies the host sends. In small rooms, everyone gets their own. */
export const copiesFor = (guests: number): number => (guests <= 2 ? guests : guests <= 4 ? 2 : 3);

/**
 * Decides who gets the film from whom, so that the host sends only a few copies. Nobody can depend on someone who
 * depends on them, because everyone only gets it from people who were placed before them.
 */
export class Sharing {
  plan: Plan = new Map();
  private readonly guests = new Map<string, Guest>();
  /** Pairs that couldn't connect. */
  private readonly apart = new Set<string>();

  constructor(private readonly now: () => number) {}

  join(id: string, canHelp: boolean, wantsHost: boolean): void {
    const known = this.guests.get(id);
    this.guests.set(id, {
      slots: 1,
      changedAt: this.now(),
      restsUntil: 0,
      lowSince: null,
      wasGood: false,
      ahead: 0,
      paces: new Map(),
      ...known,
      canHelp,
      wantsHost,
    });
    this.replan();
  }

  leave(id: string): void {
    if (this.guests.delete(id)) {
      this.replan();
    }
  }

  /** These two can't connect to each other. */
  keepApart(a: string, b: string): void {
    this.apart.add(pair(a, b));
    this.replan();
  }

  /** Someone sent something that isn't the film. They get it from now on, but don't pass it on. */
  distrust(id: string): void {
    const guest = this.guests.get(id);
    if (guest) {
      guest.restsUntil = Infinity;
      this.replan();
    }
  }

  /** Notes how someone is doing, and changes the plan if a helper can't keep up or could do more. */
  report(id: string, ahead: number, paces: readonly { id: string; pace: number }[]): void {
    const guest = this.guests.get(id);
    if (!guest) {
      return;
    }
    guest.paces = new Map(paces.map(({ id, pace }) => [id, pace]));
    guest.lowSince = ahead < AHEAD_LOW ? (guest.lowSince ?? this.now()) : null;
    guest.wasGood ||= ahead >= AHEAD_GOOD;
    guest.ahead = ahead;
    const helperId = this.plan.get(id)?.[0];
    const helper = helperId === undefined ? undefined : this.guests.get(helperId);
    // If the helper has too little too, then it isn't their fault
    const isTooLong =
      guest.lowSince !== null && this.now() - guest.lowSince >= (guest.wasGood ? LOW_LIMIT : START_LIMIT);
    if (isTooLong && helper && helper.ahead >= AHEAD_LOW) {
      helper.slots = Math.max(0, this.helpedBy(helperId!).length - 1);
      helper.changedAt = this.now();
      helper.restsUntil = this.now() + HELP_REST;
      this.replan();
    }
    this.grow(id);
  }

  /** Everyone has to load again, after a skip or for another film, so having little is nobody's fault for a while. */
  startOver(): void {
    this.guests.forEach((guest) => Object.assign(guest, { lowSince: null, wasGood: false }));
  }

  helpedBy(id: string): string[] {
    return [...this.plan].filter(([, sources]) => sources[0] === id).map(([guest]) => guest);
  }

  private grow(id: string): void {
    const guest = this.guests.get(id)!;
    const helped = this.helpedBy(id);
    const now = this.now();
    const isDoingWell =
      helped.length >= guest.slots && [id, ...helped].every((other) => this.guests.get(other)!.ahead >= AHEAD_GOOD);
    if (isDoingWell && guest.slots < HELPS_MAX && now >= guest.restsUntil && now - guest.changedAt >= HELP_GROW) {
      guest.slots++;
      guest.changedAt = now;
      this.replan();
    }
  }

  private canHelp(id: string): boolean {
    const { canHelp, restsUntil, slots } = this.guests.get(id)!;
    return canHelp && restsUntil !== Infinity && slots > 0;
  }

  private replan(): void {
    const ids = [...this.guests.keys()];
    const plan = new Map<string, string[]>();
    const steps = new Map<string, number>();
    const helped = new Map<string, number>();
    const isFromHost = (id: string) => this.plan.get(id)?.length === 0;
    const place = (id: string, sources: string[]) => {
      const [main] = sources;
      plan.set(id, sources);
      steps.set(id, main === undefined ? 1 : steps.get(main)! + 1);
      if (main !== undefined) {
        helped.set(main, (helped.get(main) ?? 0) + 1);
      }
    };

    const direct = ids.filter((id) => this.guests.get(id)!.wantsHost);
    const others = ids.filter((id) => !this.guests.get(id)!.wantsHost);
    // Those who help the most come first, and otherwise whoever is there already stays
    const rank = (id: string) => (this.canHelp(id) ? this.guests.get(id)!.slots * 2 : 0) + (isFromHost(id) ? 1 : 0);
    others.sort((a, b) => rank(b) - rank(a));
    direct.forEach((id) => place(id, []));
    const copies = Math.max(copiesFor(ids.length) - direct.length, direct.some((id) => this.canHelp(id)) ? 0 : 1);
    others.splice(0, copies).forEach((id) => place(id, []));

    for (const id of others) {
      const { paces } = this.guests.get(id)!;
      const current = this.plan.get(id)?.[0];
      const cost = (helper: string) =>
        steps.get(helper)! * STEP_COST + (paces.get(helper) ?? USUAL_PACE) * (helper === current ? 0.5 : 1);
      const possible = [...plan.keys()]
        .filter((helper) => this.canHelp(helper) && !this.apart.has(pair(id, helper)))
        .sort((a, b) => cost(a) - cost(b));
      const main = possible.find((helper) => (helped.get(helper) ?? 0) < this.guests.get(helper)!.slots);
      place(id, main === undefined ? [] : [main, ...possible.filter((helper) => helper !== main).slice(0, BACKUPS)]);
    }
    for (const [id, [main]] of plan) {
      if (this.plan.get(id)?.[0] !== main) {
        Object.assign(this.guests.get(id)!, { lowSince: null, wasGood: false });
      }
    }
    this.plan = plan;
  }
}

const pair = (a: string, b: string): string => [a, b].sort().join(" ");
