/**
 * Shapes shared by the pipeline (Node) and the viewer (browser). Only types
 * live here, so both sides can import it freely.
 */

/** `value`: static import or re-export. `dynamic`: `import()`. `type`: erased at build. */
export type ImportKind = "value" | "dynamic" | "type";

/** Where a file lives: product code, workspace packages, or tooling around it. */
export type Group = "src" | "packages" | "test" | "scripts";

export type FileNode = {
	/** Path relative to the repository root, with forward slashes. */
	id: string;
	group: Group;
	lines: number;
};

export type FileEdge = {
	from: string;
	to: string;
	kind: ImportKind;
	/** The specifier as written in the source (`@/db/client`, `./util`). */
	spec: string;
	/** 1-based line of the import in `from`, 0 when it could not be located. */
	line: number;
};

export type FileGraph = {
	generatedAt: string;
	files: FileNode[];
	edges: FileEdge[];
	/** Specifiers that resolved to nothing inside the repository, with their count. */
	external: Record<string, number>;
};

export type ModuleNode = {
	id: string;
	group: Group;
	/** Index in `CONFIG.tiers`, or -1 when no tier claims the module. */
	tier: number;
	files: string[];
	lines: number;
};

export type ModuleEdge = {
	from: string;
	to: string;
	/** File-level imports per kind. `value + dynamic` is the runtime weight. */
	value: number;
	dynamic: number;
	type: number;
	/** Indexes into `FileGraph.edges`. */
	imports: number[];
};

export type ModuleGraph = {
	modules: ModuleNode[];
	edges: ModuleEdge[];
};

/** One import that breaks an enforced dependency rule (`rules.ts`). */
export type RuleViolation = {
	rule: string;
	from: string;
	to: string;
	/** The files between `from` and `to`, for a rule that follows chains of imports. */
	via?: string[];
};

/** One import a cycle goes through, at file level. */
export type ImportRef = {
	from: string;
	to: string;
	kind: ImportKind;
	line: number;
	spec: string;
};

export type CycleCut = {
	from: string;
	to: string;
	weight: number;
	imports: ImportRef[];
};

export type ModuleCycle = {
	members: string[];
	/** Runtime imports between the members. */
	internalWeight: number;
	/** The cheapest set of module edges whose removal leaves no cycle. */
	cuts: CycleCut[];
};

export type FileCycleSummary = {
	module: string;
	/** File-level SCCs fully inside the module, largest first. */
	components: string[][];
};

export type TierViolation = {
	from: string;
	to: string;
	fromTier: number;
	toTier: number;
	weight: number;
	imports: ImportRef[];
};

export type LayerLift = {
	module: string;
	layer: number;
	/** The layer the module would sit on without its import of `to`. */
	layerWithout: number;
	to: string;
	weight: number;
	imports: ImportRef[];
};

export type Analysis = {
	/**
	 * Cycles condensed into one node each, then longest path from the sinks:
	 * `strictLayers[i]` lists the modules of layer `i`, and layer 0 depends on
	 * nothing. The members of a cycle share a layer.
	 */
	strictLayers: string[][];
	/** The same, after removing the cut edges of every cycle. */
	layers: string[][];
	cycles: ModuleCycle[];
	/** Cycles that only exist when type-only imports count as edges. */
	typeOnlyCycles: string[][];
	fileCycles: FileCycleSummary[];
	/** File-level SCCs that span more than one module. */
	crossModuleFileCycles: string[][];
	/** File-level SCCs that only close through a type-only import. */
	typeOnlyFileCycles: string[][];
	tierViolations: TierViolation[];
	lifts: LayerLift[];
};

export type DepsData = {
	tiers: string[];
	graph: FileGraph;
	modules: ModuleGraph;
	analysis: Analysis;
};
