"use strict"
import {
	produce,
	produceWithPatches,
	enableMapSet,
	enablePatches,
	Immer
} from "../src/immer"

enableMapSet()
enablePatches()

describe("Map/Set no-op produce keeps the original reference", () => {
	test("Map: setting an existing value is a no-op", () => {
		const base = new Map([
			["a", 1],
			["b", 2]
		])
		expect(produce(base, draft => draft.set("a", 1))).toBe(base)
	})

	test("Map: clear then re-add identical entries", () => {
		const base = new Map([
			["a", 1],
			["b", 2],
			["c", 3]
		])
		const next = produce(base, draft => {
			const entries = [...draft.entries()]
			draft.clear()
			for (const [key, value] of entries) draft.set(key, value)
		})
		expect(next).toBe(base)
	})

	test("Map: delete then re-add the same key", () => {
		const base = new Map([["a", 1]])
		const next = produce(base, draft => {
			draft.delete("a")
			draft.set("a", 1)
		})
		expect(next).toBe(base)
	})

	test("Set: clear then re-add identical values", () => {
		const base = new Set([1, 2, 3])
		const next = produce(base, draft => {
			const values = [...draft]
			draft.clear()
			for (const value of values) draft.add(value)
		})
		expect(next).toBe(base)
	})

	test("Set: delete then re-add keeps identity and order", () => {
		const base = new Set([1, 2, 3])
		const next = produce(base, draft => {
			draft.delete(2)
			draft.add(2)
		})
		expect(next).toBe(base)
		expect([...next]).toEqual([1, 2, 3])
	})

	test("reference identity is restored at arbitrary nesting depth", () => {
		const innerSet = new Set([1, 2])
		const innerMap = new Map([["x", innerSet]])
		const base = new Map([["k", {m: innerMap}]])
		const next = produce(base, draft => {
			const entries = [...draft.get("k").m.entries()]
			draft.get("k").m.clear()
			for (const [key, value] of entries) draft.get("k").m.set(key, value)
		})
		expect(next.get("k").m).toBe(innerMap)
		expect(next.get("k").m.get("x")).toBe(innerSet)
	})

	test("nested Set behind an object and array", () => {
		const set = new Set([1, 2, 3])
		const base = {groups: [set]}
		const next = produce(base, draft => {
			const values = [...draft.groups[0]]
			draft.groups[0].clear()
			for (const value of values) draft.groups[0].add(value)
		})
		expect(next.groups[0]).toBe(set)
	})

	test("Set nested in a Set", () => {
		const inner = new Set([1, 2, 3])
		const base = new Set([inner, 9])
		const next = produce(base, draft => {
			const values = [...draft]
			draft.clear()
			for (const value of values) draft.add(value)
		})
		expect(next).toBe(base)
		expect([...next][0]).toBe(inner)
	})

	test("real changes still produce a new reference", () => {
		const map = new Map([["a", 1]])
		expect(produce(map, draft => draft.set("b", 2))).not.toBe(map)
		const set = new Set([1])
		expect(produce(set, draft => draft.add(2))).not.toBe(set)
	})

	test("no-op produce emits no patches", () => {
		const base = new Map([["a", 1]])
		const [next, patches] = produceWithPatches(base, draft => draft.set("a", 1))
		expect(next).toBe(base)
		expect(patches).toEqual([])
	})

	test("no-op nested containers behind objects and arrays emit no patches", () => {
		const inner = new Map([
			["a", 1],
			["b", 2]
		])
		const objectBase = {m: inner, n: 5}
		const [objectResult, objectPatches, objectInverse] = produceWithPatches(
			objectBase,
			draft => {
				const entries = [...draft.m.entries()]
				draft.m.clear()
				for (const [key, value] of entries) draft.m.set(key, value)
			}
		)
		expect(objectPatches).toEqual([])
		expect(objectInverse).toEqual([])
		expect(objectResult.m).toBe(inner)

		const set = new Set([1, 2, 3])
		const arrayBase = [set]
		const [arrayResult, arrayPatches] = produceWithPatches(arrayBase, draft => {
			const values = [...draft[0]]
			draft[0].clear()
			for (const value of values) draft[0].add(value)
		})
		expect(arrayPatches).toEqual([])
		expect(arrayResult[0]).toBe(set)
	})

	test("a real nested Set change still emits its patch", () => {
		const base = {m: new Set([1, 2])}
		const [, patches] = produceWithPatches(base, draft => {
			draft.m.add(3)
		})
		expect(patches).toEqual([{op: "add", path: ["m", 2], value: 3}])
	})
})

describe("Set iteration while adding", () => {
	test("for..of visits each newly added value exactly once", () => {
		const base = new Set([1, 2, 3])
		const seen = []
		const next = produce(base, draft => {
			for (const value of draft) {
				seen.push(value)
				if (value === 3) draft.add(4)
				if (value === 4) draft.add(5)
			}
		})
		expect(seen).toEqual([1, 2, 3, 4, 5])
		expect([...next]).toEqual([1, 2, 3, 4, 5])
	})

	test("forEach visits values added during traversal", () => {
		const base = new Set([1, 2, 3])
		const seen = []
		const next = produce(base, draft => {
			draft.forEach(value => {
				seen.push(value)
				if (value === 2) draft.add(9)
			})
		})
		expect(seen).toEqual([1, 2, 3, 9])
		expect([...next]).toEqual([1, 2, 3, 9])
	})

	test("re-adding an existing value during iteration does not revisit it", () => {
		const base = new Set([1, 2, 3])
		const seen = []
		produce(base, draft => {
			for (const value of draft) {
				seen.push(value)
				if (value === 1) draft.add(2)
			}
		})
		expect(seen).toEqual([1, 2, 3])
	})

	test("entries() reports each added object once", () => {
		const base = new Set([{id: 1}])
		const seenIds = []
		const next = produce(base, draft => {
			for (const [item] of draft.entries()) {
				seenIds.push(item.id)
				if (item.id === 1) draft.add({id: 2})
			}
		})
		expect(seenIds).toEqual([1, 2])
		expect([...next].map(item => item.id)).toEqual([1, 2])
	})

	test("bulk import of 12k codes terminates and stays ordered", () => {
		const base = new Set()
		const next = produce(base, draft => {
			for (let i = 0; i < 12000; i++) draft.add("code" + i)
		})
		expect(next.size).toBe(12000)
		const values = [...next]
		expect(values[0]).toBe("code0")
		expect(values[11999]).toBe("code11999")
	})
})

describe("Set ordering after moving entries between groups", () => {
	test("re-added base entries return to their original position", () => {
		const base = new Set(["a", "b", "c", "d"])
		const next = produce(base, draft => {
			draft.delete("b")
			draft.delete("d")
			draft.add("b")
			draft.add("d")
		})
		expect([...next]).toEqual(["a", "b", "c", "d"])
	})

	test("both groups follow the same ordering rule", () => {
		const state = {
			from: new Set(["a", "b", "c", "d"]),
			to: new Set(["x", "y"])
		}
		const moved = ["b", "d"]
		const next = produce(state, draft => {
			const kept = [...draft.from].filter(value => !moved.includes(value))
			draft.from.clear()
			for (const value of kept) draft.from.add(value)
			for (const value of moved) draft.to.add(value)
			draft.to.delete("y")
			draft.to.add("y")
		})
		expect([...next.from]).toEqual(["a", "c"])
		expect([...next.to]).toEqual(["x", "y", "b", "d"])
	})

	test("pagination stays consistent across pages after a no-op rebuild", () => {
		const base = new Set(Array.from({length: 12}, (_, index) => "code" + index))
		const page = (set, index, size) =>
			[...set].slice(index * size, (index + 1) * size)
		const next = produce(base, draft => {
			const values = [...draft]
			draft.clear()
			for (const value of values) draft.add(value)
		})
		expect(page(next, 0, 5)).toEqual(page(base, 0, 5))
		expect(page(next, 1, 5)).toEqual(page(base, 1, 5))
		expect(page(next, 2, 5)).toEqual(page(base, 2, 5))
	})
})

describe("Map/Set reference and ordering across configurations", () => {
	test("works with autoFreeze disabled", () => {
		const immer = new Immer({autoFreeze: false})
		const inner = new Map([["a", new Set([1, 2, 3])]])
		const base = {m: inner}
		const next = immer.produce(base, draft => {
			const entries = [...draft.m.entries()]
			draft.m.clear()
			for (const [key, value] of entries) draft.m.set(key, value)
		})
		expect(next.m).toBe(inner)
		expect(next.m.get("a")).toBe(inner.get("a"))
	})

	test("nested object edits inside a Set still finalize and freeze", () => {
		const base = new Set([{id: 1}, {id: 2}])
		const next = produce(base, draft => {
			for (const item of draft) {
				if (item.id === 1) item.id = 10
			}
		})
		expect(next).not.toBe(base)
		expect([...next].map(item => item.id)).toEqual([10, 2])
		expect(Object.isFrozen([...next][0])).toBe(true)
	})

	test("all three goals hold for ten consecutive rounds", () => {
		for (let round = 0; round < 10; round++) {
			const cache = new Map(
				Array.from({length: 500}, (_, index) => ["k" + index, index])
			)
			const sameCache = produce(cache, draft => {
				const entries = [...draft.entries()]
				draft.clear()
				for (const [key, value] of entries) draft.set(key, value)
			})
			expect(sameCache).toBe(cache)

			const codes = new Set([1, 2, 3])
			const seen = []
			const nextCodes = produce(codes, draft => {
				for (const value of draft) {
					seen.push(value)
					if (value === 3) draft.add(4)
				}
			})
			expect(seen).toEqual([1, 2, 3, 4])
			expect([...nextCodes]).toEqual([1, 2, 3, 4])

			const groups = {
				from: new Set(["a", "b", "c", "d"]),
				to: new Set(["x"])
			}
			const nextGroups = produce(groups, draft => {
				draft.from.delete("b")
				draft.from.add("b")
				draft.to.add("b")
			})
			expect([...nextGroups.from]).toEqual(["a", "b", "c", "d"])
		}
	})
})
