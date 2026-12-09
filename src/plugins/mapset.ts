// types only!
import {
	ImmerState,
	AnyMap,
	AnySet,
	MapState,
	SetState,
	DRAFT_STATE,
	getCurrentScope,
	latest,
	isDraftable,
	createProxy,
	loadPlugin,
	markChanged,
	die,
	ArchType,
	each,
	getValue,
	PluginMapSet,
	handleCrossReference,
	SetIteration
} from "../internal"

// Feature-detect `Iterator.from` (added in ES2025) without augmenting the
// global scope. Declaring `var Iterator` in a `declare global` block leaks a
// conflicting global variable into the bundled `.d.ts` (TS2403 when compiled
// against the ESNext lib). We cast via `globalThis` to satisfy the type checker
// while keeping the runtime feature detect accurate. (#1273)
const _globalIterator = (globalThis as any).Iterator as
	| undefined
	| {from: <T>(iterable: Iterator<T>) => IterableIterator<T>}
const hasIteratorFrom = typeof _globalIterator?.from === "function"

export function enableMapSet() {
	class DraftMap extends Map {
		[DRAFT_STATE]: MapState

		constructor(target: AnyMap, parent?: ImmerState) {
			super()
			this[DRAFT_STATE] = {
				type_: ArchType.Map,
				parent_: parent,
				scope_: parent ? parent.scope_ : getCurrentScope()!,
				modified_: false,
				finalized_: false,
				copy_: undefined,
				assigned_: undefined,
				base_: target,
				draft_: this as any,
				isManual_: false,
				revoked_: false,
				callbacks_: []
			}
		}

		get size(): number {
			const state: MapState = this[DRAFT_STATE]
			assertUnrevoked(state)
			return latest(state).size
		}

		has(key: any): boolean {
			const state: MapState = this[DRAFT_STATE]
			assertUnrevoked(state)
			return latest(state).has(key)
		}

		set(key: any, value: any) {
			const state: MapState = this[DRAFT_STATE]
			assertUnrevoked(state)
			if (!latest(state).has(key) || latest(state).get(key) !== value) {
				prepareMapCopy(state)
				markChanged(state)
				state.assigned_!.set(key, true)
				state.copy_!.set(key, value)
				state.assigned_!.set(key, true)
				handleCrossReference(state, key, value)
			}
			return this
		}

		delete(key: any): boolean {
			if (!this.has(key)) {
				return false
			}

			const state: MapState = this[DRAFT_STATE]
			assertUnrevoked(state)
			prepareMapCopy(state)
			markChanged(state)
			if (state.base_.has(key)) {
				state.assigned_!.set(key, false)
			} else {
				state.assigned_!.delete(key)
			}
			state.copy_!.delete(key)
			return true
		}

		clear() {
			const state: MapState = this[DRAFT_STATE]
			assertUnrevoked(state)
			if (latest(state).size) {
				prepareMapCopy(state)
				markChanged(state)
				state.assigned_ = new Map()
				each(state.base_, key => {
					state.assigned_!.set(key, false)
				})
				state.copy_!.clear()
			}
		}

		forEach(cb: (value: any, key: any, self: any) => void, thisArg?: any) {
			const state: MapState = this[DRAFT_STATE]
			assertUnrevoked(state)
			prepareMapCopy(state)
			latest(state).forEach((_value: any, key: any, _map: any) => {
				cb.call(thisArg, this.get(key), key, this)
			})
		}

		get(key: any): any {
			const state: MapState = this[DRAFT_STATE]
			assertUnrevoked(state)
			const value = latest(state).get(key)
			if (state.finalized_ || !isDraftable(value)) {
				return value
			}
			if (value !== state.base_.get(key)) {
				return value // either already drafted or reassigned
			}
			// despite what it looks, this creates a draft only once, see above condition
			const draft = createProxy(state.scope_, value, state, key)
			prepareMapCopy(state)
			state.copy_!.set(key, draft)
			return draft
		}

		keys(): IterableIterator<any> {
			const state: MapState = this[DRAFT_STATE]
			assertUnrevoked(state)
			prepareMapCopy(state)
			return latest(state).keys()
		}

		values(): IterableIterator<any> {
			const iterator = this.keys()
			return iteratorFrom({
				next: () => {
					const r = iterator.next()
					/* istanbul ignore next */
					if (r.done) return r
					const value = this.get(r.value)
					return {
						done: false,
						value
					}
				}
			})
		}

		entries(): IterableIterator<[any, any]> {
			const iterator = this.keys()
			return iteratorFrom({
				next: () => {
					const r = iterator.next()
					/* istanbul ignore next */
					if (r.done) return r
					const value = this.get(r.value)
					return {
						done: false,
						value: [r.value, value]
					}
				}
			})
		}

		[Symbol.iterator]() {
			return this.entries()
		}
	}

	function iteratorFrom<T, TReturn>(
		iterable: Iterator<T, TReturn>
	): IterableIterator<T> {
		if (hasIteratorFrom) {
			return _globalIterator!.from(iterable)
		}

		const iterator: IterableIterator<T> = {
			...iterable,
			[Symbol.iterator]: () => iterator
		}

		return iterator
	}

	function proxyMap_<T extends AnyMap>(
		target: T,
		parent?: ImmerState
	): [T, MapState] {
		// @ts-ignore
		const map = new DraftMap(target, parent)
		return [map as any, map[DRAFT_STATE]]
	}

	function prepareMapCopy(state: MapState) {
		if (!state.copy_) {
			state.assigned_ = new Map()
			state.copy_ = new Map(state.base_)
		}
	}

	class DraftSet extends Set {
		[DRAFT_STATE]: SetState
		constructor(target: AnySet, parent?: ImmerState) {
			super()
			this[DRAFT_STATE] = {
				type_: ArchType.Set,
				parent_: parent,
				scope_: parent ? parent.scope_ : getCurrentScope()!,
				modified_: false,
				finalized_: false,
				copy_: undefined,
				base_: target,
				draft_: this,
				drafts_: new Map(),
				baseOrder_: undefined,
				orderDirty_: false,
				iterators_: undefined,
				revoked_: false,
				isManual_: false,
				assigned_: undefined,
				callbacks_: []
			}
		}

		get size(): number {
			const state: SetState = this[DRAFT_STATE]
			assertUnrevoked(state)
			return state.copy_ ? state.copy_.size : state.base_.size
		}

		has(value: any): boolean {
			const state: SetState = this[DRAFT_STATE]
			assertUnrevoked(state)
			// bit of trickery here, to be able to recognize both the value, and the draft of its value
			if (!state.copy_) {
				return state.base_.has(value)
			}
			if (state.copy_.has(value)) return true
			if (state.drafts_.has(value) && state.copy_.has(state.drafts_.get(value)))
				return true
			return false
		}

		add(value: any): any {
			const state: SetState = this[DRAFT_STATE]
			assertUnrevoked(state)
			// Membership checks stay O(1); ordering is normalized lazily on the
			// next read/finalize, so a long sequence of writes cannot degrade.
			if (setHas(state, value)) {
				return this
			}

			prepareSetCopy(state)
			markChanged(state)
			if (getBaseIndex(state, value) !== undefined) state.orderDirty_ = true
			state.copy_!.add(value)
			handleCrossReference(state, value, value)
			notifyIterators(state, value)
			return this
		}

		delete(value: any): any {
			const state: SetState = this[DRAFT_STATE]
			assertUnrevoked(state)
			if (!setHas(state, value)) {
				return false
			}

			prepareSetCopy(state)
			markChanged(state)
			if (state.copy_!.delete(value)) {
				return true
			}
			const draft = state.drafts_.get(value)
			return draft !== undefined ? state.copy_!.delete(draft) : false
		}

		clear() {
			const state: SetState = this[DRAFT_STATE]
			assertUnrevoked(state)
			const size = state.copy_ ? state.copy_.size : state.base_.size
			if (!size) return
			prepareSetCopy(state)
			markChanged(state)
			state.copy_!.clear()
			state.orderDirty_ = false
		}

		values(): IterableIterator<any> {
			const state: SetState = this[DRAFT_STATE]
			assertUnrevoked(state)
			prepareSetCopy(state)
			normalizeSetOrder(state)
			return createSetIterator(state)
		}

		entries(): IterableIterator<[any, any]> {
			const iterator = this.values()
			return iteratorFrom({
				next: () => {
					const result = iterator.next()
					if (result.done) return result
					return {done: false, value: [result.value, result.value]}
				}
			})
		}

		keys(): IterableIterator<any> {
			return this.values()
		}

		[Symbol.iterator]() {
			return this.values()
		}

		forEach(cb: any, thisArg?: any) {
			const iterator = this.values()
			let result = iterator.next()
			while (!result.done) {
				cb.call(thisArg, result.value, result.value, this)
				result = iterator.next()
			}
		}
	}
	function proxySet_<T extends AnySet>(
		target: T,
		parent?: ImmerState
	): [T, SetState] {
		// @ts-ignore
		const set = new DraftSet(target, parent)
		return [set as any, set[DRAFT_STATE]]
	}

	function prepareSetCopy(state: SetState) {
		if (!state.copy_) {
			// create drafts for all entries to preserve insertion order
			state.copy_ = new Set()
			state.baseOrder_ = new Map()
			state.base_.forEach(value => {
				if (isDraftable(value)) {
					const draft = createProxy(state.scope_, value, state, value)
					state.drafts_.set(value, draft)
					state.copy_!.add(draft)
					state.baseOrder_!.set(value, state.baseOrder_!.size)
					state.baseOrder_!.set(draft, state.baseOrder_!.size - 1)
				} else {
					state.copy_!.add(value)
					state.baseOrder_!.set(value, state.baseOrder_!.size)
				}
			})
		}
	}

	function getBaseIndex(state: SetState, value: any): number | undefined {
		if (!state.baseOrder_) return undefined
		const index = state.baseOrder_.get(value)
		if (index !== undefined) return index
		const draft = state.drafts_.get(value)
		return draft === undefined ? undefined : state.baseOrder_.get(draft)
	}

	// O(1) membership check that recognizes both a value and its draft.
	function setHas(state: SetState, value: any): boolean {
		if (!state.copy_) {
			return state.base_.has(value)
		}
		if (state.copy_.has(value)) return true
		const draft = state.drafts_.get(value)
		return draft !== undefined && state.copy_.has(draft)
	}

	// Reorders `copy_` so base entries that were deleted and re-added return to
	// their original position. Entries not present in the base stay in relative
	// insertion order and are appended after the base entries. The merge walks
	// the base once, so normalization is linear in the number of entries.
	function normalizeSetOrder(state: SetState) {
		if (!state.copy_ || !state.orderDirty_) return
		state.orderDirty_ = false

		const copy = state.copy_
		const presentBaseValues = new Set()
		const extraEntries: any[] = []
		for (const value of copy) {
			if (getBaseIndex(state, value) === undefined) {
				extraEntries.push(value)
			}
		}
		state.base_.forEach(baseValue => {
			const draft = state.drafts_.get(baseValue)
			if (copy.has(baseValue) || (draft !== undefined && copy.has(draft))) {
				presentBaseValues.add(baseValue)
			}
		})
		// Rebuild in place so any live iterator keeps observing the same Set
		// instance when it checks whether a queued entry was removed.
		copy.clear()
		state.base_.forEach(baseValue => {
			if (!presentBaseValues.has(baseValue)) return
			// Base values may have been replaced by their drafts in the copy.
			const draft = state.drafts_.get(baseValue)
			const representative =
				draft !== undefined && state.copy_!.has(draft) ? draft : baseValue
			copy.add(representative)
		})
		for (const value of extraEntries) copy.add(value)
	}

	function notifyIterators(state: SetState, value: any) {
		if (!state.iterators_) return
		for (const iteration of state.iterators_) {
			// Every value already scheduled (snapshot entries or values added
			// earlier in the traversal) is skipped, so each entry is processed
			// once. The check is O(1) thanks to the per-iteration `seen` set.
			if (!iteration.done && !iteration.seen.has(value)) {
				iteration.seen.add(value)
				iteration.queue.push(value)
			}
		}
	}

	function createSetIterator(state: SetState): IterableIterator<any> {
		normalizeSetOrder(state)
		const iteration: SetIteration = {
			queue: [...state.copy_!],
			index: 0,
			done: false,
			seen: new Set(state.copy_!)
		}
		const iterators = (state.iterators_ ??= new Set())
		iterators.add(iteration)

		const iterator = iteratorFrom({
			next: () => {
				if (iteration.index >= iteration.queue.length) {
					iteration.done = true
					iterators.delete(iteration)
					return {value: undefined, done: true}
				}
				// Skip entries removed from the draft while iteration was paused.
				while (
					iteration.index < iteration.queue.length &&
					!state.copy_!.has(iteration.queue[iteration.index])
				) {
					iteration.index++
				}
				if (iteration.index >= iteration.queue.length) {
					iteration.done = true
					iterators.delete(iteration)
					return {value: undefined, done: true}
				}
				const value = iteration.queue[iteration.index++]
				return {value, done: false}
			}
		})
		return iterator
	}

	function assertUnrevoked(state: any /*ES5State | MapState | SetState*/) {
		if (state.revoked_) die(3, JSON.stringify(latest(state)))
	}

	function fixSetContents(target: ImmerState) {
		// Finalize draft entries and make sure base entries keep their original
		// insertion order even after delete/re-add round-trips.
		if (target.type_ === ArchType.Set && target.copy_) {
			normalizeSetOrder(target as SetState)
			const copy = new Set(target.copy_)
			target.copy_.clear()
			copy.forEach(value => {
				target.copy_!.add(getValue(value))
			})
		}
	}

	loadPlugin(PluginMapSet, {proxyMap_, proxySet_, fixSetContents})
}
