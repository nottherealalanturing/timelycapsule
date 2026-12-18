import { Slot } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider } from '../src/lib/auth-context';
import { KeysProvider } from '../src/lib/keys-context';
import { installNativeCrypto } from '../src/lib/native-crypto';

/**
 * Root layout — providers only, no navigation logic of its own. The actual
 * routing decision (which stack a visitor sees) lives in app/index.tsx and
 * app/(app)/_layout.tsx, each reading `useAuth()` from these providers.
 *
 * KeysProvider wraps AuthProvider (not the other way around) because
 * AuthProvider's login()/logout() use it.
 *
 * Deliberately no deep-link URL capture here — E0.2 proved fragment
 * survival for a future reveal route, but no route in this ticket consumes
 * a captured URL, so wiring one here would be dead code. That belongs with
 * whichever ticket ships the reveal screen.
 */
installNativeCrypto();

export default function RootLayout() {
  return (
    <KeysProvider>
      <AuthProvider>
        {/* Every screen is light, so the icons and clock are always dark, whatever the phone's theme. */}
        <StatusBar style="dark" />
        <Slot />
      </AuthProvider>
    </KeysProvider>
  );
}
