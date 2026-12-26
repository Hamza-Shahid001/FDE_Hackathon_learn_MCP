import { describe, expect, it } from "vitest";
import { adminDenial, keyFor, notePrefix } from "../src/index";

const alice = { origin: "https://example.com", orgId: "org-1", userId: "alice", role: "admin", scopes: [] };
const bob = { ...alice, userId: "bob", role: "member" };
const aliceElsewhere = { ...alice, orgId: "org-2" };

describe("note isolation", () => {
	it("one user's note key is outside another user's prefix", () => {
		const aliceNote = keyFor(alice, "note-1");
		expect(aliceNote.startsWith(notePrefix(alice))).toBe(true);
		expect(aliceNote.startsWith(notePrefix(bob))).toBe(false);
		expect(aliceNote.startsWith(notePrefix(aliceElsewhere))).toBe(false);
	});
});

describe("admin-only tool", () => {
	it("returns a 403-style error for a member", () => {
		const denied = adminDenial(bob);
		expect(denied?.isError).toBe(true);
		expect(denied?.content[0].text).toContain("403 Forbidden");
	});

	it("lets an admin through", () => {
		expect(adminDenial(alice)).toBeNull();
	});
});
