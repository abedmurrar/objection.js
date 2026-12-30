import { isObject } from '../../utils/objectUtils';

// An id for an error message. The text of a `Buffer` is its bytes, and that of a
// `Buffer` that went through JSON is "[object Object]".
function describeId(id: unknown): string {
  if (Array.isArray(id)) {
    return id.map(describeId).join(',');
  } else if (id instanceof Uint8Array) {
    return `0x${Buffer.from(id).toString('hex')}`;
  } else {
    return isObject(id) ? JSON.stringify(id) : String(id);
  }
}

export { describeId };
