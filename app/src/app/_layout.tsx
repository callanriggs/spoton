import { Stack } from 'expo-router';

/** One screen: "Here". No tabs or header -- the screen draws its own. */
export default function RootLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
