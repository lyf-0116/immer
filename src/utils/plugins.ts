import {
	ImmerState,
	Patch,
	Drafted,
	ImmerBaseState,
	AnyMap,
	AnySet,
	ArchType,
	die,
	ImmerScope,
	ProxyArrayState
} from "../internal"

export const PluginMapSet = "MapSet"
export const PluginPatches = "Patches"
export const PluginArrayMethods = "ArrayMethods"

export type PatchesPlugin = {
	generatePatches_(
		state: ImmerState,
		basePath: PatchPath,
		rootScope: ImmerScope
	): void
	generateReplacementPatches_(
		base: any,
		replacement: any,
		rootScope: ImmerScope
	): void
	applyPatches_<T>(draft: T, patches: readonly Patch[]): T
	getPath: (state: ImmerState) => PatchPath | null
}

export type MapSetPlugin = {
	proxyMap_<T extends AnyMap>(target: T, parent?: ImmerState): [T, ImmerState]
	proxySet_<T extends AnySet>(target: T, parent?: ImmerState): [T, ImmerState]
	fixSetContents: (state: ImmerState) => void
}

// A single live iteration over a draft Set. `queue` is a snapshot taken when
// the iterator is created; values added while iterating are appended once, so
// every entry is visited exactly once without risking an endless loop.
export interface SetIteration {
	queue: any[]
	index: number
	done: boolean
	// Entries already scheduled for this iteration, giving O(1) duplicate
	// detection when values are added during traversal.
	seen: Set<any>
}

export type ArrayMethodsPlugin = {
	createMethodInterceptor: (state: ProxyArrayState, method: string) => Function
	isArrayOperationMethod: (method: string) => boolean
	isMutatingArrayMethod: (method: string) => boolean
}

/** Plugin utilities */
const plugins: {
	Patches?: PatchesPlugin
	MapSet?: MapSetPlugin
	ArrayMethods?: ArrayMethodsPlugin
} = {}

type Plugins = typeof plugins

export function getPlugin<K extends keyof Plugins>(
	pluginKey: K
): Exclude<Plugins[K], undefined> {
	const plugin = plugins[pluginKey]
	if (!plugin) {
		die(0, pluginKey)
	}
	// @ts-ignore
	return plugin
}

export let isPluginLoaded = <K extends keyof Plugins>(pluginKey: K): boolean =>
	!!plugins[pluginKey]

export let clearPlugin = <K extends keyof Plugins>(pluginKey: K): void => {
	delete plugins[pluginKey]
}

export function loadPlugin<K extends keyof Plugins>(
	pluginKey: K,
	implementation: Plugins[K]
): void {
	if (!plugins[pluginKey]) plugins[pluginKey] = implementation
}
/** Map / Set plugin */

export interface MapState extends ImmerBaseState {
	type_: ArchType.Map
	copy_: AnyMap | undefined
	base_: AnyMap
	revoked_: boolean
	draft_: Drafted<AnyMap, MapState>
}

export interface SetState extends ImmerBaseState {
	type_: ArchType.Set
	copy_: AnySet | undefined
	base_: AnySet
	drafts_: Map<any, Drafted> // maps the original value to the draft value in the new set
	// Position of every base entry (indexed by both the original value and its
	// draft), used to restore base entries to their original insertion order
	// after a delete/re-add. Built lazily on first mutation.
	baseOrder_?: Map<any, number>
	// True when `copy_` contains base entries that were re-added after deletion;
	// the copy is reordered lazily on the next read/finalize.
	orderDirty_?: boolean
	// Live iterators created on the draft; notified when a value is added.
	iterators_?: Set<SetIteration>
	revoked_: boolean
	draft_: Drafted<AnySet, SetState>
}

/** Patches plugin */

export type PatchPath = (string | number)[]
