// The demo has no push server: reminders show from the page while it is open.
const pub = new Uint8Array(65);
pub.toString = () => "";
export const loadKeys = () => ({ pub, keep() {} });
export const endpointOk = () => false;
export const sendPush = async () => "failed";
