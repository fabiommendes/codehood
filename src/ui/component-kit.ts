import href from "@/styles/component-kit.css?url";

/// URL of the stylesheet kit (`component-kit.css`), a hashed asset of the build.
/// Each interactive component adopts it in its shadow root, so its controls
/// look like the ones of the page. Only code that Vite builds may import this
/// module: specs run without Vite and must not reach it.
export const componentKitHref: string = href;
