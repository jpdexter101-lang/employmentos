// Only the explicit demo entry point can use sample data. Its hash routes
// never change the document, so edits stay in memory until reload or exit.
export const inDemo = typeof window !== "undefined" && location.pathname === "/" &&
  new URLSearchParams(location.search).get("demo") === "1";
export const demoUrl = "/?demo=1#/jobs";
export const screenLink = (path: string) => inDemo ? "#" + path : path;
