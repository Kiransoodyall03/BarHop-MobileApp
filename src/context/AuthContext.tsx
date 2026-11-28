import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from '../firebase/config';
import { initPurchases, resetPurchasesUser } from '../services/purchasesModule';
import { subscribeToProfile, updateProfile } from '../services/profileService';
import type { ConsumerProfile } from '../types';

interface AuthContextValue {
  user: User | null;
  // Live users/{uid} document (null until loaded / while signed out).
  profile: ConsumerProfile | null;
  // True until Firebase restores the persisted session on cold start.
  initializing: boolean;
  // True while the first profile snapshot for the current user is in flight.
  profileLoading: boolean;
  // Signed in but hasn't finished the profile wizard yet.
  needsOnboarding: boolean;
  // Profile done, but the first-run tutorial hasn't been seen yet.
  needsTutorial: boolean;
  // Marks the tutorial as seen (finished or skipped) and lets the user through.
  completeTutorial: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  profile: null,
  initializing: true,
  profileLoading: false,
  needsOnboarding: false,
  needsTutorial: false,
  completeTutorial: () => {},
});

export function AuthProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<ConsumerProfile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  // Local escape hatch: the Firestore write below normally flips the gate via
  // the profile snapshot, but if it's rejected the user must still get in.
  // Keyed by uid so it can never carry over to another account on this device.
  const [tutorialDismissedFor, setTutorialDismissedFor] = useState<string | null>(null);

  useEffect(
    () =>
      onAuthStateChanged(auth, (nextUser) => {
        setUser(nextUser);
        setInitializing(false);
        // Bind RevenueCat to the Firebase uid — that binding is what lets the
        // webhook map a purchase back to users/{uid}. No-op where billing is
        // unconfigured or unsupported (Expo Go).
        if (nextUser) initPurchases(nextUser.uid);
        else resetPurchasesUser();
      }),
    []
  );

  useEffect(() => {
    if (!user) {
      setProfile(null);
      setProfileLoading(false);
      return;
    }
    setProfileLoading(true);
    const unsubscribe = subscribeToProfile(user.uid, (nextProfile) => {
      setProfile(nextProfile);
      setProfileLoading(false);
    });
    return unsubscribe;
  }, [user]);

  const needsOnboarding = !!user && !profileLoading && !profile?.profileCompleted;
  const needsTutorial =
    !!user &&
    !profileLoading &&
    !!profile?.profileCompleted &&
    !profile.tutorialCompleted &&
    tutorialDismissedFor !== user.uid;

  const uid = user?.uid;
  const completeTutorial = useCallback(() => {
    if (!uid) return;
    setTutorialDismissedFor(uid);
    // Deliberately not awaited — nobody should wait on the network to start.
    updateProfile(uid, { tutorialCompleted: true }).catch((error) => {
      console.warn('[AuthContext] could not save tutorialCompleted:', error);
    });
  }, [uid]);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        initializing,
        profileLoading,
        needsOnboarding,
        needsTutorial,
        completeTutorial,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
