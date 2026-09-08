import React from 'react';
import { useAuthStore } from '@/store/useAuthStore';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';

interface LogoutConfirmationProps {
  trigger: React.ReactElement;
  onConfirmed?: () => void;
}

export function LogoutConfirmation({ trigger, onConfirmed }: LogoutConfirmationProps) {
  const { logout } = useAuthStore();

  const confirmLogout = () => {
    logout();
    onConfirmed?.();
  };

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent className="border-border bg-card">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-serif text-xl">Are you sure you want to log out?</AlertDialogTitle>
          <AlertDialogDescription>
            You will need to request a new OTP the next time you sign in.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={confirmLogout}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            Log out
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}