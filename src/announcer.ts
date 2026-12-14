import { compassPhrase, relativePhrase, spokenDistance } from './geo';

export const ARRIVAL_M = 30;
export const MIN_GAP_MS = 10_000;
const OFF_COURSE_DEG = 30;
const BACK_ON_COURSE_DEG = 20;

/** Size of the announcement step at a given distance: 100 m below 500 m, else 250 m. */
function stepAt(distance: number): number {
  return distance < 500 ? 100 : 250;
}

/** The next announcement boundary strictly below `distance` (…, 750, 500, 400, 300, 200, 100). */
export function nextBoundaryBelow(distance: number): number {
  if (distance > 500) return 500 + Math.ceil((distance - 500) / 250 - 1) * 250;
  return Math.max(0, Math.ceil(distance / 100 - 1) * 100);
}

/**
 * Decides when to speak. Pure logic, no browser APIs: feed it the current
 * distance and direction, it returns a sentence or null.
 *
 * Sentences describe where the target lies ("Dein Ziel liegt …"), never where
 * to go: the direction is a straight line and may cross impassable terrain.
 */
export class Announcer {
  private started = false;
  private arrived = false;
  private onCourse = true;
  private lastSpokenAt = -Infinity;
  private lastSpokenDistance = Infinity;

  constructor(private readonly targetName = 'Dein Ziel') {}

  /**
   * @param now       timestamp in ms
   * @param distance  metres to the target
   * @param bearing   absolute bearing to the target, degrees
   * @param rel       target angle relative to the phone (-180..180), or null if heading unknown
   */
  update(now: number, distance: number, bearing: number, rel: number | null): string | null {
    if (distance < ARRIVAL_M) {
      if (this.arrived) return null;
      this.arrived = true;
      this.started = true;
      return this.spoken(now, distance, 'Du bist angekommen.');
    }
    if (this.arrived && distance > ARRIVAL_M * 2) this.arrived = false;
    if (this.arrived) return null;

    const where = `${this.targetName} liegt ${rel === null ? compassPhrase(bearing) : relativePhrase(rel)}, ${spokenDistance(distance)}.`;

    if (!this.started) {
      this.started = true;
      this.onCourse = rel === null || Math.abs(rel) <= OFF_COURSE_DEG;
      return this.spoken(now, distance, where);
    }

    if (rel !== null && Math.abs(rel) < BACK_ON_COURSE_DEG) this.onCourse = true;
    if (now - this.lastSpokenAt < MIN_GAP_MS) return null;

    if (distance <= nextBoundaryBelow(this.lastSpokenDistance)) {
      return this.spoken(now, distance, where);
    }
    if (distance >= this.lastSpokenDistance + stepAt(distance)) {
      return this.spoken(now, distance, `Du entfernst dich. ${where}`);
    }
    if (rel !== null && this.onCourse && Math.abs(rel) > OFF_COURSE_DEG) {
      this.onCourse = false;
      return this.spoken(now, distance, where);
    }
    return null;
  }

  private spoken(now: number, distance: number, text: string): string {
    this.lastSpokenAt = now;
    this.lastSpokenDistance = distance;
    return text;
  }
}
