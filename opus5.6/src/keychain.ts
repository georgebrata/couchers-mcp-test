const SERVICE = 'couchers-mcp';
const ACCOUNT = 'api-key';

export const readKeychain = async (): Promise<string | undefined> => {
  try {
    const { Entry } = await import('@napi-rs/keyring');
    const value = new Entry(SERVICE, ACCOUNT).getPassword();
    return value === null || value === '' ? undefined : value;
  } catch {
    return undefined;
  }
};

export const writeKeychain = async (key: string): Promise<void> => {
  const { Entry } = await import('@napi-rs/keyring');
  new Entry(SERVICE, ACCOUNT).setPassword(key);
};

export const deleteKeychain = async (): Promise<void> => {
  const { Entry } = await import('@napi-rs/keyring');
  new Entry(SERVICE, ACCOUNT).deletePassword();
};
