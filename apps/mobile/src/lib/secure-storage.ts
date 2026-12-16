/**
 * The only module that talks to expo-secure-store; every SecureStore read, write and delete in the app goes through it.
 *
 * One place that decides how every SecureStore secret in this app is kept on iOS: readable only while the phone is
 * unlocked (the app never reads them in the background), and never copied to another device through a backup or
 * device transfer (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`). Everything stored here is meant to belong to this phone:
 * session tokens, the passphrase-wrapped account key record, the guest capsule key, the local draft key and one-time
 * recipient tokens. A new phone signs in and recovers with the passphrase or recovery key instead.
 *
 * Android ignores `keychainAccessible`; its keys are already kept out of backups by the SecureStore config plugin.
 *
 * Two facts from expo-secure-store's iOS source that matter when this is switched on:
 *  - Reads and deletes do not depend on the accessibility option, so only writes carry it.
 *  - Writing over an existing item updates the value only (`SecItemUpdate` with just the value), so an item written
 *    earlier with the default accessibility keeps it. That cannot happen for an iOS app that has never shipped, but
 *    a Simulator or test phone that ran an earlier build must be erased (the Keychain survives uninstall).
 */
import * as SecureStore from 'expo-secure-store';

/** Built per write, not at import, so importing this module never touches the native module. */
const writeOptions = (): SecureStore.SecureStoreOptions => ({ keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });

export const getSecret = (key: string): Promise<string | null> => SecureStore.getItemAsync(key);

export const setSecret = (key: string, value: string): Promise<void> => SecureStore.setItemAsync(key, value, writeOptions());

export const deleteSecret = (key: string): Promise<void> => SecureStore.deleteItemAsync(key);
