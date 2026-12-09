import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  duplicateAccountMarkers,
  retainedModelWhileProviderLocked,
} from "./ProviderModelPicker.logic";

const claude = ProviderDriverKind.make("claudeAgent");
const opus = { slug: "claude-opus-5-5", name: "Claude Opus 5.5", shortName: "Opus 5.5" };
const sonnet = { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", shortName: "Sonnet 5.5" };
const retained = (enabled: boolean, isAvailable: boolean, models = [sonnet, opus]) =>
  retainedModelWhileProviderLocked({ driverKind: claude, enabled, isAvailable, models }, opus.slug);

describe("retainedModelWhileProviderLocked", () => {
  it("shows a hidden saved model while its provider cannot run", () => {
    expect(retained(false, true)).toBe(opus);
    expect(retained(true, false)).toBe(opus);
    expect(retained(false, true, [sonnet])).toEqual({ slug: opus.slug, name: opus.slug });
    expect(retained(true, true)).toBeUndefined();
    expect(retainedModelWhileProviderLocked(null, opus.slug)).toBeUndefined();
  });
});

describe("duplicate account markers", () => {
  const row = (id: string, displayName: string) => ({
    instanceId: ProviderInstanceId.make(id),
    displayName,
  });
  it("qualifies only matching labels, without exposing IDs or reading account data", () => {
    const a = row("sensitive-customer-one", "  Studio  A ");
    const b = row("sensitive-customer-two", "studio a");
    const c = row("sensitive-customer-three", "Lab");
    const first = duplicateAccountMarkers([a, b, c]);
    expect(first.size).toBe(2);
    expect(first.get(a.instanceId)).toMatch(/^#[A-Z0-9]{4,7}$/);
    expect(first.get(b.instanceId)).not.toBe(first.get(a.instanceId));
    expect(first.has(c.instanceId)).toBe(false);
    expect(duplicateAccountMarkers([c, b, a])).toEqual(first);
    expect(duplicateAccountMarkers([a, b, c].map((entry) => ({ ...entry })))).toEqual(first);
    expect(duplicateAccountMarkers([a, { ...b, displayName: "Elsewhere" }]).size).toBe(0);
  });

  it("distinguishes even identical full hashes without revealing IDs or depending on row order", () => {
    const entries = [row("qa-hnd4t5", "Studio"), row("qa-1peags2", "Studio")];
    const markers = duplicateAccountMarkers(entries);
    expect([...markers.values()].sort()).toEqual(["#1FXWHLJ-1", "#1FXWHLJ-2"]);
    expect(duplicateAccountMarkers([...entries].reverse())).toEqual(markers);
  });

  it("lengthens a colliding short marker rather than trusting row order", () => {
    const entries = [row("qa-6989", "Studio"), row("qa-10186", "Studio")];
    const markers = duplicateAccountMarkers(entries);
    const tags = [...markers.values()];
    expect(new Set(tags).size).toBe(2);
    expect(tags.every((tag) => tag.length > 5)).toBe(true);
    expect(duplicateAccountMarkers([...entries].reverse())).toEqual(markers);
  });
});
