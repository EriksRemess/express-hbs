export type AnyObject = Record<string, unknown>;
export type NodeStyleCallback<T = unknown> = (err: Error | null, value?: T) => void;
export type CacheResult<Callback, T> = Callback extends null | undefined ? Promise<T> : void;
export type ExpressRenderCallback = (err: Error | null, html: string | null) => void;
export type ExpressRenderFunction = ExpressHbs['___express'];
export type LocalHandlebars = import('./handlebars.d.ts').LocalHandlebars;
export type CompileHook = (instance: ExpressHbs, source: string, filename?: string) => Function;
export type EngineOptions = AnyObject & {
    extname?: string;
    cache?: boolean;
    partialsDir?: string | string[];
    layoutsDir?: string | string[];
    restrictLayoutsTo?: string;
    viewsDir?: string | string[];
    defaultLayout?: string | false;
    refreshPartialsManifest?: boolean;
    contentHelperName?: string;
    blockHelperName?: string;
    handlebars?: import('./handlebars.d.ts').HandlebarsLike;
    i18n?: {
        __: Function;
        __n: Function;
    };
    onCompile?: CompileHook;
    templateOptions?: AnyObject;
};
/**
 * Handlebars view engine wrapper compatible with Express.
 */
declare class ExpressHbs {
    _defaultHandlebars: import("./handlebars.d.ts").LocalHandlebars;
    /** @type {LocalHandlebars} */
    handlebars: LocalHandlebars;
    SafeString: new (value: string) => {
        toString(): string;
        toHTML(): string;
    };
    Utils: {
        escapeExpression(value: unknown): string;
    };
    cwd: string;
    _options: any;
    cache: Map<any, any>;
    _templateLoadId: number;
    defaultLayoutTemplates: Function[];
    isPartialCachingComplete: boolean;
    hasAsyncHelpers: boolean;
    _partialsManifestGeneration: number;
    _partialsLoadId: number;
    _publishedPartialsLoadId: number;
    _partialsRevision: number;
    /** @type {{ fullPath: string, name: string }[] | null} */
    partialsManifest: {
        fullPath: string;
        name: string;
    }[] | null;
    partialsManifestKey: any;
    partialsSourceCache: any;
    partialsMetadataCache: any;
    _managedPartialValues: Map<any, any>;
    uncachedLayoutCache: Map<any, any>;
    uncachedTemplateCache: Map<any, any>;
    partialsDir: any;
    layoutsDir: any;
    restrictLayoutsTo: any;
    restrictLayoutsRootRealpath: any;
    layoutRestrictionRootRealpaths: Map<any, any>;
    viewsDirOpt: any;
    normalizedViewsDirCacheInput: any;
    normalizedViewsDirCacheValue: string | false | string[];
    layoutPathCache: Map<any, any>;
    filenameDirCache: Map<any, any>;
    /** @type {CompileHook | undefined} */
    onCompile: CompileHook | undefined;
    _engineHelpers: Map<any, any>;
    _engineHelpersHandlebars: import("./handlebars.d.ts").LocalHandlebars;
    /**
     * Initializes engine state and caches.
     */
    constructor();
    /**
     * Syncs convenience aliases with the active Handlebars instance.
     *
     * @returns {void}
     */
    _syncHandlebarsAliases(): void;
    /**
     * Normalizes and caches the active views directory option.
     *
     * @param {string | string[] | undefined} viewsDir
     * @returns {string | string[] | undefined}
     */
    _normalizeViewsDir(viewsDir: string | string[] | undefined): string | string[] | undefined;
    /**
     * Memoizes dirname lookups for template files.
     *
     * @param {string} filename
     * @returns {string}
     */
    _dirname(filename: string): string;
    /**
     * Removes engine-managed helpers from the previously active Handlebars instance.
     *
     * @returns {void}
     */
    _clearEngineHelpers(): void;
    /**
     * Registers an engine-managed helper on the active Handlebars instance.
     *
     * @param {string} name
     * @param {Function} fn
     * @returns {void}
     */
    _registerEngineHelper(name: string, fn: Function): void;
    /**
     * Stores content for a named block.
     *
     * @param {string} name
     * @param {AnyObject} options
     * @param {unknown} context
     * @returns {void}
     */
    content(name: string, options: AnyObject, context: unknown): void;
    /**
     * Resolves a layout name to an absolute path.
     *
     * @param {string} filename
     * @param {string} layout
     * @param {string | string[]} viewsDir
     * @returns {string | undefined}
     */
    layoutPath(filename: string, layout: string, viewsDir: string | string[]): string | undefined;
    /**
     * Returns ordered layout path candidates and their implicit safe roots.
     *
     * @param {string} filename
     * @param {string} layout
     * @param {string | string[]} viewsDir
     * @param {boolean} [declarative]
     * @returns {{ filename: string, root: string }[]}
     */
    _layoutPathCandidates(filename: string, layout: string, viewsDir: string | string[], declarative?: boolean): {
        filename: string;
        root: string;
    }[];
    /**
     * Loads the first layout candidate that exists, preserving directory order.
     *
     * @param {string} filename
     * @param {string} layout
     * @param {boolean} useCache
     * @param {string | string[]} viewsDir
     * @param {{ seenLayouts?: Set<string>, signal?: AbortSignal, allowedRoot?: string, declarative?: boolean }} [context]
     * @returns {Promise<Function[]>}
     */
    _cacheLayoutCandidates(filename: string, layout: string, useCache: boolean, viewsDir: string | string[], context?: {
        seenLayouts?: Set<string>;
        signal?: AbortSignal;
        allowedRoot?: string;
        declarative?: boolean;
    }): Promise<Function[]>;
    /**
     * Extracts a declared layout directive from template source.
     *
     * @param {string} str
     * @returns {string | undefined}
     */
    declaredLayout(str: string): string | undefined;
    /**
     * Finds and resolves a declared layout from template source.
     *
     * @param {string} str
     * @param {string} filename
     * @returns {string | undefined}
     */
    declaredLayoutFile(str: string, filename: string): string | undefined;
    /**
     * Resolves the implicit safe root for declarative layouts.
     *
     * @param {string} filename
     * @param {string | string[] | undefined} viewsDir
     * @param {string} layout
     * @returns {string | undefined}
     */
    _getImplicitDeclaredLayoutRestrictionRoot(filename: string, viewsDir: string | string[] | undefined, layout: string): string | undefined;
    /**
     * Builds a human-friendly template filename for error messages.
     *
     * @param {string | undefined} filename
     * @param {string | string[] | undefined} viewsDir
     * @returns {string | undefined}
     */
    _toErrorFilename(filename: string | undefined, viewsDir: string | string[] | undefined): string | undefined;
    /**
     * Resolves the implicit safe root for programmatic `options.layout`.
     *
     * @param {string} filename
     * @param {string | string[]} viewsDir
     * @param {string} layout
     * @returns {string | undefined}
     */
    _getImplicitLayoutRestrictionRoot(filename: string, viewsDir: string | string[], layout: string): string | undefined;
    /**
     * Validates that a layout path is inside an allowed root.
     *
     * @param {string} layoutFile
     * @param {string | undefined} allowedRoot
     * @returns {Promise<string>}
     */
    _ensureLayoutWithinRoot(layoutFile: string, allowedRoot: string | undefined): Promise<string>;
    /**
     * Validates that a layout path is inside `restrictLayoutsTo`, when configured.
     *
     * @param {string} layoutFile
     * @returns {Promise<string | undefined>}
     */
    _ensureInRestrictLayoutsTo(layoutFile: string): Promise<string | undefined>;
    /**
     * Loads and compiles a layout and its parent chain.
     *
     * @param {string} layoutFile
     * @param {boolean} useCache
     * @param {string | string[]} viewsDir
     * @param {string | undefined} [allowedRoot]
     * @param {{ seenLayouts?: Set<string>, signal?: AbortSignal, layoutBaseDir?: string, skipMissing?: boolean }} [context]
     * @returns {Promise<Function[]>}
     */
    _cacheLayout(layoutFile: string, useCache: boolean, viewsDir: string | string[], allowedRoot?: string | undefined, context?: {
        seenLayouts?: Set<string>;
        signal?: AbortSignal;
        layoutBaseDir?: string;
        skipMissing?: boolean;
    }): Promise<Function[]>;
    /**
     * @overload
     * @param {string} layoutFile
     * @param {boolean} useCache
     * @param {null | undefined} [cb]
     * @param {string | string[]} [viewsDir]
     * @returns {Promise<Function[]>}
     */
    /**
     * @template {NodeStyleCallback<Function[] | null> | null | undefined} Callback
     * @overload
     * @param {string} layoutFile
     * @param {boolean} useCache
     * @param {Callback} cb
     * @param {string | string[]} [viewsDir]
     * @returns {CacheResult<Callback, Function[]>}
     */
    /** Callback/Promise wrapper for layout caching. */
    cacheLayout(layoutFile: string, useCache: boolean, cb?: null | undefined, viewsDir?: string | string[]): Promise<Function[]>;
    /**
     * @overload
     * @param {string} layoutFile
     * @param {boolean} useCache
     * @param {null | undefined} [cb]
     * @param {string | string[]} [viewsDir]
     * @returns {Promise<Function[]>}
     */
    /**
     * @template {NodeStyleCallback<Function[] | null> | null | undefined} Callback
     * @overload
     * @param {string} layoutFile
     * @param {boolean} useCache
     * @param {Callback} cb
     * @param {string | string[]} [viewsDir]
     * @returns {CacheResult<Callback, Function[]>}
     */
    /** Callback/Promise wrapper for layout caching. */
    cacheLayout<Callback extends NodeStyleCallback<Function[] | null> | null | undefined>(layoutFile: string, useCache: boolean, cb: Callback, viewsDir?: string | string[]): CacheResult<Callback, Function[]>;
    /**
     * Discovers and compiles partials from configured directories.
     *
     * @param {string | string[]} viewsDir
     * @param {AbortSignal} [signal]
     * @returns {Promise<boolean>}
     */
    _cachePartials(viewsDir: string | string[], signal?: AbortSignal): Promise<boolean>;
    /**
     * @overload
     * @param {null | undefined} [cb]
     * @param {string | string[]} [viewsDir]
     * @returns {Promise<boolean>}
     */
    /**
     * @template {NodeStyleCallback<boolean> | null | undefined} Callback
     * @overload
     * @param {Callback} cb
     * @param {string | string[]} [viewsDir]
     * @returns {CacheResult<Callback, boolean>}
     */
    /** Callback/Promise wrapper for partial caching. */
    cachePartials(cb?: null | undefined, viewsDir?: string | string[]): Promise<boolean>;
    /**
     * @overload
     * @param {null | undefined} [cb]
     * @param {string | string[]} [viewsDir]
     * @returns {Promise<boolean>}
     */
    /**
     * @template {NodeStyleCallback<boolean> | null | undefined} Callback
     * @overload
     * @param {Callback} cb
     * @param {string | string[]} [viewsDir]
     * @returns {CacheResult<Callback, boolean>}
     */
    /** Callback/Promise wrapper for partial caching. */
    cachePartials<Callback extends NodeStyleCallback<boolean> | null | undefined>(cb: Callback, viewsDir?: string | string[]): CacheResult<Callback, boolean>;
    /**
     * Clears partial directory manifest so it can be rebuilt on next render.
     *
     * @returns {void}
     */
    invalidatePartialsManifest(): void;
    /**
     * Removes partials registered from `partialsDir` when they still point at the engine-managed value.
     *
     * @returns {void}
     */
    _unregisterManagedPartials(): void;
    /**
     * Configures this instance and returns an Express-compatible render function.
     *
     * @param {EngineOptions} [options]
     * @returns {ExpressRenderFunction}
     */
    express(options?: EngineOptions): ExpressRenderFunction;
    /**
     * Backward-compatible Express 4 alias for `express()`.
     *
     * @param {EngineOptions} [options]
     * @returns {ExpressRenderFunction}
     */
    express4(options?: EngineOptions): ExpressRenderFunction;
    /**
     * Loads default layout templates when configured.
     *
     * @param {boolean} useCache
     * @param {string | string[]} viewsDir
     * @param {AbortSignal} [signal]
     * @returns {Promise<Function[] | null>}
     */
    _loadDefaultLayout(useCache: boolean, viewsDir: string | string[], signal?: AbortSignal): Promise<Function[] | null>;
    /**
     * @overload
     * @param {boolean} useCache
     * @param {null | undefined} [cb]
     * @param {string | string[]} [viewsDir]
     * @returns {Promise<Function[] | null>}
     */
    /**
     * @template {NodeStyleCallback<Function[] | null> | null | undefined} Callback
     * @overload
     * @param {boolean} useCache
     * @param {Callback} cb
     * @param {string | string[]} [viewsDir]
     * @returns {CacheResult<Callback, Function[] | null>}
     */
    /** Callback/Promise wrapper for default layout loading. */
    loadDefaultLayout(useCache: boolean, cb?: null | undefined, viewsDir?: string | string[]): Promise<Function[] | null>;
    /**
     * @overload
     * @param {boolean} useCache
     * @param {null | undefined} [cb]
     * @param {string | string[]} [viewsDir]
     * @returns {Promise<Function[] | null>}
     */
    /**
     * @template {NodeStyleCallback<Function[] | null> | null | undefined} Callback
     * @overload
     * @param {boolean} useCache
     * @param {Callback} cb
     * @param {string | string[]} [viewsDir]
     * @returns {CacheResult<Callback, Function[] | null>}
     */
    /** Callback/Promise wrapper for default layout loading. */
    loadDefaultLayout<Callback extends NodeStyleCallback<Function[] | null> | null | undefined>(useCache: boolean, cb: Callback, viewsDir?: string | string[]): CacheResult<Callback, Function[] | null>;
    /**
     * Registers a Handlebars helper.
     *
     * @param {string | Record<string, Function>} name
     * @param {Function} [fn]
     * @returns {void}
     */
    registerHelper(name: string | Record<string, Function>, fn?: Function): void;
    /**
     * Registers a Handlebars partial by compiling the provided source.
     *
     * @param {string} name
     * @param {string} source
     * @param {string} [filename]
     * @param {string | string[]} [viewsDir]
     * @returns {void}
     */
    registerPartial(name: string, source: string, filename?: string, viewsDir?: string | string[]): void;
    /**
     * Creates a partial that compiles itself on first use.
     *
     * @param {string} name
     * @param {string} source
     * @param {string} filename
     * @param {string | string[]} [viewsDir]
     * @returns {Function}
     */
    _createLazyPartial(name: string, source: string, filename: string, viewsDir?: string | string[]): Function;
    /**
     * Compiles a template source string.
     *
     * @param {string} source
     * @param {string} [filename]
     * @param {string | string[]} [viewsDir]
     * @returns {Function}
     */
    compile(source: string, filename?: string, viewsDir?: string | string[]): Function;
    /**
     * Registers an async helper that resolves values after initial render.
     *
     * @param {string} name
     * @param {Function} fn
     * @returns {void}
     */
    registerAsyncHelper(name: string, fn: Function): void;
    get hasGlobalTemplateOptions(): boolean;
    /**
     * Returns global template options.
     *
     * @returns {AnyObject}
     */
    getTemplateOptions(): AnyObject;
    /**
     * Replaces global template options.
     *
     * @param {AnyObject} templateOptions
     * @returns {void}
     */
    updateTemplateOptions(templateOptions: AnyObject): void;
    /**
     * Reads local template options from current locals.
     *
     * @param {AnyObject} locals
     * @returns {AnyObject}
     */
    getLocalTemplateOptions(locals: AnyObject): AnyObject;
    /**
     * Updates local template options on locals.
     *
     * @param {AnyObject} locals
     * @param {AnyObject | undefined} localTemplateOptions
     * @returns {AnyObject | undefined}
     */
    updateLocalTemplateOptions(locals: AnyObject, localTemplateOptions: AnyObject | undefined): AnyObject | undefined;
    /**
     * Creates a fresh engine instance.
     *
     * @returns {ExpressHbs}
     */
    create(): ExpressHbs;
    /**
     * Renders a compiled template with merged template options.
     *
     * @param {Function} template
     * @param {AnyObject} locals
     * @param {Record<string, string | Function>} [partials]
     * @returns {string}
     */
    _renderTemplate(template: Function, locals: AnyObject, partials?: Record<string, string | Function>): string;
    /**
     * Renders template output through zero or more layout templates.
     *
     * @param {Function} template
     * @param {AnyObject} locals
     * @param {Function[] | null} layoutTemplates
     * @param {Record<string, string | Function>} [partials]
     * @returns {string}
     */
    _renderWithLayouts(template: Function, locals: AnyObject, layoutTemplates: Function[] | null, partials?: Record<string, string | Function>): string;
    /**
     * Returns uncached layout info while avoiding rereads for unchanged files.
     *
     * @param {string} filename
     * @param {string | string[]} viewsDir
     * @param {AbortSignal} [signal]
     * @param {string} [layoutBaseDir]
     * @returns {Promise<{ compiled: Function, parentLayoutFile: string | undefined }>}
     */
    _getUncachedLayoutInfo(filename: string, viewsDir: string | string[], signal?: AbortSignal, layoutBaseDir?: string): Promise<{
        compiled: Function;
        parentLayoutFile: string | undefined;
    }>;
    /**
     * Returns uncached template info while avoiding rereads for unchanged files.
     *
     * @param {string} filename
     * @param {string | string[]} viewsDir
     * @param {AbortSignal} [signal]
     * @returns {Promise<{ type: 'template', source: string, template: Function, declaredLayout: string | undefined, declaredLayoutFile: string | undefined }>}
     */
    _getUncachedTemplateInfo(filename: string, viewsDir: string | string[], signal?: AbortSignal): Promise<{
        type: 'template';
        source: string;
        template: Function;
        declaredLayout: string | undefined;
        declaredLayoutFile: string | undefined;
    }>;
    /**
     * Returns compiled template info, optionally reading from cache.
     *
     * @param {string} filename
     * @param {string | null} source
     * @param {boolean} useCache
     * @param {string | string[]} viewsDir
     * @param {AbortSignal} [signal]
     * @returns {Promise<{ type: 'template', source: string, template: Function, declaredLayout: string | undefined, declaredLayoutFile: string | undefined }>}
     */
    _getSourceTemplate(filename: string, source: string | null, useCache: boolean, viewsDir: string | string[], signal?: AbortSignal): Promise<{
        type: 'template';
        source: string;
        template: Function;
        declaredLayout: string | undefined;
        declaredLayoutFile: string | undefined;
    }>;
    /**
     * Resolves which layout templates should be applied to render request.
     *
     * @param {string} filename
     * @param {{ declaredLayout?: string, declaredLayoutFile?: string }} templateInfo
     * @param {AnyObject} options
     * @param {string | string[]} viewsDir
     * @param {AbortSignal} [signal]
     * @returns {Promise<Function[] | null>}
     */
    _resolveLayoutTemplates(filename: string, templateInfo: {
        declaredLayout?: string;
        declaredLayoutFile?: string;
    }, options: AnyObject, viewsDir: string | string[], signal?: AbortSignal): Promise<Function[] | null>;
    /**
     * Updates replacement entries for a subset of async placeholders.
     *
     * @param {Record<string, unknown>} values
     * @param {Record<string, unknown>} replacements
     * @param {string[]} changedKeys
     * @param {Record<string, string>} escapedIds
     * @returns {void}
     */
    _updateAsyncReplacements(values: Record<string, unknown>, replacements: Record<string, unknown>, changedKeys: string[], escapedIds: Record<string, string>): void;
    /**
     * Resolves each nested representation after its dependencies, retaining unknown IDs for later batches.
     *
     * @param {Record<string, unknown>} values
     * @param {Record<string, unknown>} replacements
     * @param {string[]} nestedValueKeys
     * @param {Record<string, string>} escapedIds
     * @param {{ pending: Map<string, { text: string, escapeAfter?: boolean, escapeHtml?: boolean }>, poll: () => boolean }} [state]
     * @returns {string[]}
     */
    _resolveNestedAsyncReplacements(values: Record<string, unknown>, replacements: Record<string, unknown>, nestedValueKeys: string[], escapedIds: Record<string, string>, state?: {
        pending: Map<string, {
            text: string;
            escapeAfter?: boolean;
            escapeHtml?: boolean;
        }>;
        poll: () => boolean;
    }): string[];
    /**
     * Replaces async placeholder ids in a string.
     *
     * @param {unknown} text
     * @param {Record<string, unknown>} replacements
     * @param {number} [replacementCount]
     * @returns {unknown}
     */
    _replaceValue(text: unknown, replacements: Record<string, unknown>, replacementCount?: number): unknown;
    /**
     * Resolves pending async helper values.
     *
     * @param {Map<string, Promise<unknown>> | Record<string, Promise<unknown>>} cache
     * @returns {Promise<Record<string, unknown>>}
     */
    _resolveAsyncValues(cache: Map<string, Promise<unknown>> | Record<string, Promise<unknown>>): Promise<Record<string, unknown>>;
    /**
     * Awaits async helper work that was queued but removed from the final output.
     *
     * @param {Map<string, Promise<unknown>> | Record<string, Promise<unknown>>} resolverCache
     * @returns {Promise<void>}
     */
    _drainAsyncValues(resolverCache: Map<string, Promise<unknown>> | Record<string, Promise<unknown>>): Promise<void>;
    /**
     * Repeatedly resolves async placeholders until the output is stable.
     *
     * @param {Map<string, Promise<unknown>> | Record<string, Promise<unknown>>} resolverCache
     * @param {string} html
     * @returns {Promise<string>}
     */
    _resolveAsyncHtml(resolverCache: Map<string, Promise<unknown>> | Record<string, Promise<unknown>>, html: string): Promise<string>;
    /**
     * Core renderer used by Express adapter.
     *
     * @param {string} filename
     * @param {string | null} source
     * @param {AnyObject & { signal?: AbortSignal }} options
     * @returns {Promise<string>}
     */
    _renderFile(filename: string, source: string | null, options: AnyObject & {
        signal?: AbortSignal;
    }): Promise<string>;
    /**
     * @overload
     * @param {string} filename
     * @param {AnyObject | null | undefined} options
     * @param {ExpressRenderCallback} cb
     * @returns {void}
     */
    /**
     * @overload
     * @param {string} filename
     * @param {string | null} source
     * @param {AnyObject | null | undefined} options
     * @param {ExpressRenderCallback} cb
     * @returns {void}
     */
    /** Express view-engine entry point. */
    ___express(filename: string, options: AnyObject | null | undefined, cb: ExpressRenderCallback): void;
    /**
     * @overload
     * @param {string} filename
     * @param {AnyObject | null | undefined} options
     * @param {ExpressRenderCallback} cb
     * @returns {void}
     */
    /**
     * @overload
     * @param {string} filename
     * @param {string | null} source
     * @param {AnyObject | null | undefined} options
     * @param {ExpressRenderCallback} cb
     * @returns {void}
     */
    /** Express view-engine entry point. */
    ___express(filename: string, source: string | null, options: AnyObject | null | undefined, cb: ExpressRenderCallback): void;
}
declare const _default: ExpressHbs;
export default _default;
