// The demo keeps no passwords: nothing to encrypt.
export const secretBox = () => ({ seal: (v) => v, open: (v) => v, locked: () => false });
