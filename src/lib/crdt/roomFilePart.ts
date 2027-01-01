/**
 * How much of a file the server hands over at a time (45.1): as base64 in JSON it
 * is a third more, and a function's answer is at most 4.5 MB. Shared with `api/`.
 */
export const FILE_PART_BYTES = 3 * 1024 * 1024
