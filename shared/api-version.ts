// Match only the last segment of the path, never a hostname such as https://v3.
export function hasApiVersion(pathname: string) {
    return /\/v\d+(?:(?:alpha|beta)\d*)?\/?$/i.test(pathname);
}
