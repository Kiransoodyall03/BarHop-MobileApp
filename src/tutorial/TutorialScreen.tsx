import React, { useCallback } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import TutorialPager from './TutorialPager';

/**
 * The tutorial as a navigation screen. It is mounted under two route names:
 *
 *  - `Tutorial` — the first-run gate. AppNavigator shows it instead of the main
 *    app until it's finished or skipped; finishing records that on the profile,
 *    which is what lets the user through.
 *  - `TutorialReplay` — opened from Profile. Finishing just closes it.
 */
export default function TutorialScreen() {
  const navigation = useNavigation();
  const route = useRoute();
  const { completeTutorial } = useAuth();
  const isReplay = route.name === 'TutorialReplay';

  const handleFinish = useCallback(() => {
    if (isReplay) {
      navigation.goBack();
    } else {
      completeTutorial();
    }
  }, [completeTutorial, isReplay, navigation]);

  return <TutorialPager onFinish={handleFinish} />;
}
