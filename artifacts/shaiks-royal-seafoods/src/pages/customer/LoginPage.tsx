import React, { useState } from 'react';
import { Navbar } from '@/components/Navbar';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  useSendOtp,
  useVerifyOtp,
  useUpdateMyProfile,
  type AuthToken,
} from '@workspace/api-client-react';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocation } from 'wouter';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, Phone, ShieldCheck, UserRound } from 'lucide-react';
import { useRequireNoAuth } from '@/hooks/useAuthGuard';

const phoneSchema = z.object({
  phone: z.string().regex(/^\+?[1-9]\d{9,14}$/, 'Enter a valid phone number (e.g. +919999999999)'),
});

const otpSchema = z.object({
  otp: z.string().regex(/^\d{6}$/, 'OTP must be 6 digits'),
});

const profileSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(80),
  lastName: z.string().trim().min(1, 'Last name is required').max(80),
  defaultAddress: z.string().trim().min(5, 'Enter your complete delivery address').max(500),
});

export default function LoginPage() {
  useRequireNoAuth();
  const [, setLocation] = useLocation();
  const { setAuth } = useAuthStore();
  const [step, setStep] = useState<'phone' | 'otp' | 'profile'>('phone');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [pendingAuth, setPendingAuth] = useState<AuthToken | null>(null);

  const sendOtpMutation = useSendOtp();
  const verifyOtpMutation = useVerifyOtp();
  const updateProfileMutation = useUpdateMyProfile({
    request: pendingAuth
      ? { headers: { Authorization: `Bearer ${pendingAuth.token}` } }
      : undefined,
  });

  const phoneForm = useForm<z.infer<typeof phoneSchema>>({
    resolver: zodResolver(phoneSchema),
    defaultValues: { phone: '' },
  });

  const otpForm = useForm<z.infer<typeof otpSchema>>({
    resolver: zodResolver(otpSchema),
    defaultValues: { otp: '' },
  });

  const profileForm = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    defaultValues: { firstName: '', lastName: '', defaultAddress: '' },
  });

  const onPhoneSubmit = (values: z.infer<typeof phoneSchema>) => {
    sendOtpMutation.mutate(
      { data: { phone: values.phone } },
      {
        onSuccess: (res) => {
          setPhoneNumber(values.phone);
          setStep('otp');
          toast.success(res.message || 'OTP sent successfully');
        },
        onError: (err: any) => {
          toast.error(err?.data?.error || 'Failed to send OTP');
        },
      }
    );
  };

  const onOtpSubmit = (values: z.infer<typeof otpSchema>) => {
    verifyOtpMutation.mutate(
      { data: { phone: phoneNumber, otp: values.otp } },
      {
        onSuccess: (res) => {
          if (res.user.role === 'customer' && res.needsProfile) {
            setPendingAuth(res);
            setStep('profile');
            toast.success('Mobile number verified');
            return;
          }

          setAuth(res.token, res.user);
          toast.success('Logged in successfully');
          if (res.user.role === 'admin') setLocation('/admin');
          else if (res.user.role === 'executive') setLocation('/executive');
          else setLocation('/products');
        },
        onError: (err: any) => {
          toast.error(err?.data?.error || 'Invalid OTP');
        },
      }
    );
  };

  const onProfileSubmit = (values: z.infer<typeof profileSchema>) => {
    if (!pendingAuth) {
      toast.error('Your verification session has expired. Please start again.');
      setStep('phone');
      return;
    }

    updateProfileMutation.mutate(
      { data: values },
      {
        onSuccess: (user) => {
          setAuth(pendingAuth.token, user);
          toast.success(`Welcome, ${user.firstName || values.firstName}!`);
          setLocation('/products');
        },
        onError: (err: any) => {
          toast.error(err?.data?.error || 'Could not save your profile');
        },
      }
    );
  };

  const resetToPhone = () => {
    setPendingAuth(null);
    setPhoneNumber('');
    otpForm.reset();
    profileForm.reset();
    setStep('phone');
  };

  const title = step === 'profile' ? 'Complete Your Profile' : 'Welcome Back';
  const description = step === 'phone'
    ? 'Enter your mobile number to access the royal portal'
    : step === 'otp'
      ? `Enter the 6-digit code sent to ${phoneNumber}`
      : 'Just a few details before your first order';

  return (
    <div className="min-h-screen flex flex-col bg-background relative overflow-hidden">
      {/* Decorative blurred blob */}
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-primary/10 rounded-full blur-[100px] pointer-events-none"></div>
      
      <Navbar />

      <div className="flex-1 flex items-center justify-center p-4 z-10">
        <Card className="w-full max-w-md border-primary/20 shadow-2xl bg-card/80 backdrop-blur-xl">
          <CardHeader className="text-center space-y-4 pb-8">
            <div className="mx-auto w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center border border-primary/20 mb-2">
              {step === 'phone'
                ? <Phone className="h-8 w-8 text-primary" />
                : step === 'otp'
                  ? <ShieldCheck className="h-8 w-8 text-primary" />
                  : <UserRound className="h-8 w-8 text-primary" />}
            </div>
            <CardTitle className="font-serif text-3xl font-bold">{title}</CardTitle>
            <CardDescription className="text-base">{description}</CardDescription>
          </CardHeader>
          <CardContent>
            {step === 'phone' ? (
              <Form {...phoneForm}>
                <form onSubmit={phoneForm.handleSubmit(onPhoneSubmit)} className="space-y-6">
                  <FormField
                    control={phoneForm.control}
                    name="phone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Phone Number</FormLabel>
                        <FormControl>
                          <Input placeholder="+91 99999 99999" className="h-12 text-lg bg-background/50 focus-visible:ring-primary" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <Button 
                    type="submit" 
                    className="w-full h-12 text-lg rounded-xl" 
                    disabled={sendOtpMutation.isPending}
                  >
                    {sendOtpMutation.isPending && <Loader2 className="mr-2 h-5 w-5 animate-spin" />}
                    Send Secure OTP
                  </Button>
                </form>
              </Form>
            ) : step === 'otp' ? (
              <Form {...otpForm}>
                <form onSubmit={otpForm.handleSubmit(onOtpSubmit)} className="space-y-6">
                  <FormField
                    control={otpForm.control}
                    name="otp"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>One-Time Password</FormLabel>
                        <FormControl>
                          <Input 
                            placeholder="• • • • • •" 
                            className="h-14 text-center text-2xl tracking-[0.5em] bg-background/50 focus-visible:ring-primary font-mono" 
                            maxLength={6}
                            {...field} 
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <div className="flex flex-col gap-4">
                    <Button 
                      type="submit" 
                      className="w-full h-12 text-lg rounded-xl shadow-[0_0_15px_rgba(212,175,55,0.2)]" 
                      disabled={verifyOtpMutation.isPending}
                    >
                      {verifyOtpMutation.isPending && <Loader2 className="mr-2 h-5 w-5 animate-spin" />}
                      Verify & Enter
                    </Button>
                    <Button 
                      type="button" 
                      variant="ghost" 
                      className="text-muted-foreground hover:text-primary"
                      onClick={resetToPhone}
                    >
                      Change Phone Number
                    </Button>
                  </div>
                </form>
              </Form>
            ) : (
              <Form {...profileForm}>
                <form onSubmit={profileForm.handleSubmit(onProfileSubmit)} className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <FormField
                      control={profileForm.control}
                      name="firstName"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>First Name</FormLabel>
                          <FormControl>
                            <Input autoComplete="given-name" className="h-11 bg-background/50 focus-visible:ring-primary" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={profileForm.control}
                      name="lastName"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Last Name</FormLabel>
                          <FormControl>
                            <Input autoComplete="family-name" className="h-11 bg-background/50 focus-visible:ring-primary" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <FormItem>
                    <FormLabel>Verified Mobile Number</FormLabel>
                    <FormControl>
                      <Input value={phoneNumber} readOnly className="h-11 bg-secondary/20 text-muted-foreground" />
                    </FormControl>
                  </FormItem>

                  <FormField
                    control={profileForm.control}
                    name="defaultAddress"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Default Delivery Address</FormLabel>
                        <FormControl>
                          <Textarea
                            rows={4}
                            autoComplete="street-address"
                            placeholder="House / flat, street, landmark, area, Vijayawada"
                            className="resize-none bg-background/50 focus-visible:ring-primary"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <Button
                    type="submit"
                    className="w-full h-12 text-lg rounded-xl shadow-[0_0_15px_rgba(212,175,55,0.2)]"
                    disabled={updateProfileMutation.isPending}
                  >
                    {updateProfileMutation.isPending && <Loader2 className="mr-2 h-5 w-5 animate-spin" />}
                    Save & Continue
                  </Button>
                </form>
              </Form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
