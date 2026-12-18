import { Tabs } from 'expo-router';
import { Image, type ColorValue, type ImageSourcePropType } from 'react-native';
import homeIcon from '../../../assets/tabs/home.png';
import notificationsIcon from '../../../assets/tabs/notifications.png';
import profileIcon from '../../../assets/tabs/profile.png';
import receivedIcon from '../../../assets/tabs/received.png';
import { colors } from '../../../src/lib/tokens';

/**
 * Four tabs, matching plan/02-UX-DESIGN.md §"Navigation" (bottom tabs —
 * Home · Received · [FAB: New] · Notifications · Profile). The "New
 * capsule" FAB is a modal action, not a tab route, and capsule
 * creation/browsing itself is out of this ticket's scope — these are
 * placeholder screens establishing the shell a later ticket fills in.
 */
const icon = (source: ImageSourcePropType) =>
  function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Image source={source} style={{ width: size, height: size, tintColor: color }} />;
  };

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.brass,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.overlay, borderTopColor: colors.rule },
      }}
    >
      <Tabs.Screen name="home" options={{ title: 'Home', tabBarIcon: icon(homeIcon) }} />
      <Tabs.Screen name="received" options={{ title: 'Received', tabBarIcon: icon(receivedIcon) }} />
      <Tabs.Screen name="notifications" options={{ title: 'Notifications', tabBarIcon: icon(notificationsIcon) }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: icon(profileIcon) }} />
    </Tabs>
  );
}
