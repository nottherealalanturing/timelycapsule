import { Alert, Linking } from 'react-native';
import { Button } from './form';

export const PRIVACY_POLICY_URL = 'https://timelycapsule.com/legal/privacy';

/** Both stores ask for the policy to be reachable from inside the app. */
export function PrivacyLink() {
  const open = () =>
    void Linking.openURL(PRIVACY_POLICY_URL).catch(() =>
      Alert.alert('Could not open the privacy policy', `You can read it at ${PRIVACY_POLICY_URL}`),
    );
  return <Button quiet label="Privacy policy" onPress={open} />;
}
