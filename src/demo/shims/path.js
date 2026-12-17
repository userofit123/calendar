export const join = (...parts) => parts.join("/").replace(/\/+/g, "/");
export const sep = "/";
export default { join, sep };
