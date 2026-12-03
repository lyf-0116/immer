import {
	die,
	Draft,
	isDraft,
	shallowCopy,
	each,
	DRAFT_STATE,
	set,
	get,
	ImmerState,
	isDraftable,
	isFrozen,
	isSet
} from "../internal"

/** Takes a snapshot of the current state of a draft and finalizes it (but without freezing). This is a great utility to print the current state during debugging (no Proxies in the way). The output of current can also be safely leaked outside the producer. */
export function current<T>(value: Draft<T>): T
export function current(value: Draft<any>): any {
	if (!isDraft(value)) die(10, value)
	return currentImpl(value)
}

function currentImpl(value: any): any {
	if (!isDraftable(value) || isFrozen(value)) return value
	const state: ImmerState | undefined = value[DRAFT_STATE]
	let copy: any
	let strict = true // Default to strict for compatibility
	if (state) {
		if (!state.modified_) return state.base_
		// Optimization: avoid generating new drafts while snapshotting.
		// Use a dedicated "finalizing" flag rather than `finalized_`: the latter
		// means the draft is permanently done and drives finalization/patch
		// generation, so leaving it set after a thrown copy or recursion would
		// corrupt the whole producer. The try/finally always resets the flag.
		state.finalizing_ = true
		try {
			copy = shallowCopy(value, state.scope_.immer_.useStrictShallowCopy_)
			strict = state.scope_.immer_.shouldUseStrictIteration()
			// Rebuild Sets so snapshots replace their draft values in insertion order.
			const source = copy
			const setCopy = isSet(copy)
			if (setCopy) copy = new Set()
			// Children a draft still shares with its base hold no drafts, so they are reused as is
			const base = !setCopy ? state.base_ : undefined
			each(
				source,
				(key, childValue) => {
					if (base !== undefined && childValue === get(base, key, state.type_))
						return
					set(copy, key, currentImpl(childValue))
				},
				strict
			)
		} finally {
			state.finalizing_ = false
		}
	} else {
		copy = shallowCopy(value, true)
		// Rebuild Sets so snapshots replace their draft values in insertion order.
		const source = copy
		const setCopy = isSet(copy)
		if (setCopy) copy = new Set()
		each(
			source,
			(_key, childValue) => {
				set(copy, _key, currentImpl(childValue))
			},
			strict
		)
	}
	return copy
}
