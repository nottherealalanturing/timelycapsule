import { UNSUPPORTED_TITLE, unsupportedMessage } from '@tc/media-sanitize';
import { Alert } from 'react-native';

/** One question at a time: several files can be picked together. */
let queue: Promise<unknown> = Promise.resolve();

/** Attach unchanged, or cancel. Dismissing the question cancels. */
export function confirmAttachUnchanged(name: string): Promise<boolean> {
  const answer = queue.then(
    () =>
      new Promise<boolean>((resolve) => {
        Alert.alert(
          UNSUPPORTED_TITLE,
          unsupportedMessage(name),
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Attach unchanged', onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        );
      }),
  );
  queue = answer;
  return answer;
}
