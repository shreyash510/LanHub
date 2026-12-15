/**
 * Public key that checks LAN Chess updates shared between colleagues.
 * Only builds signed with the matching private key (kept on the developer's
 * computer, never in this repo) can be installed through "update from a colleague".
 */
export const UPDATE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAAzh/mv98OuU6jKLSCFdeSVFQlP7qE17WmueUEUEvmIA=
-----END PUBLIC KEY-----`;
