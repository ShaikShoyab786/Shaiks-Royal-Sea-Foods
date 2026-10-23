import { usePageContent } from '@/lib/pageContent';
import React, { useEffect, useRef, useState } from 'react';
import { Navbar } from '@/components/Navbar';
import { PageImageBanner } from '@/components/PageImageBanner';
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
import { Link, useLocation } from 'wouter';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, Mail, Phone, ShieldCheck, UserRound } from 'lucide-react';
import { useRequireNoAuth } from '@/hooks/useAuthGuard';

const emailSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
});

const otpSchema = z.object({
  otp: z.string().regex(/^\d{6}$/, 'OTP must be 6 digits'),
});

const profileSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(80),
  lastName: z.string().trim().min(1, 'Last name is required').max(80),
  phone: z.string().regex(/^\+?[1-9]\d{9,14}$/, 'Enter a valid phone number (e.g. +919999999999)'),
  defaultAddress: z.string().trim().min(5, 'Enter your complete delivery address').max(500),
});

export default function LoginPage() {
  const t = usePageContent();
  useRequireNoAuth();
  const [, setLocation] = useLocation();
  const { setAuth } = useAuthStore();
  const [step, setStep] = useState<'email' | 'otp' | 'profile'>('email');
  const [emailAddress, setEmailAddress] = useState('');
  const [pendingAuth, setPendingAuth] = useState<AuthToken | null>(null);
  const [otpError, setOtpError] = useState('');
  const otpInputRef = useRef<HTMLInputElement>(null);

  const sendOtpMutation = useSendOtp();
  const verifyOtpMutation = useVerifyOtp();
  const updateProfileMutation = useUpdateMyProfile({
    request: pendingAuth
      ? { headers: { Authorization: `Bearer ${pendingAuth.token}` } }
      : undefined,
  });

  const emailForm = useForm<z.infer<typeof emailSchema>>({
    resolver: zodResolver(emailSchema),
    defaultValues: { email: '' },
  });

  useEffect(() => {
    if (step === 'otp') {
      otpInputRef.current?.focus();
    }
  }, [step]);

  const profileForm = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    defaultValues: { firstName: '', lastName: '', phone: '', defaultAddress: '' },
  });

  const onEmailSubmit = (values: z.infer<typeof emailSchema>) => {
    sendOtpMutation.mutate(
      { data: { email: values.email, portal: 'customer' } },
      {
        onSuccess: (res) => {
          setEmailAddress(values.email);
          setStep('otp');
          toast.success(res.message || 'OTP sent successfully');
        },
        onError: (err: any) => {
          toast.error(err?.data?.error || 'Failed to send OTP');
        },
      }
    );
  };

  const onOtpSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = otpSchema.safeParse({
      otp: new FormData(event.currentTarget).get('otp'),
    });
    if (!result.success) {
      setOtpError(result.error.issues[0]?.message || 'OTP must be 6 digits');
      return;
    }
    setOtpError('');
    verifyOtpMutation.mutate(
      { data: { email: emailAddress, otp: result.data.otp, portal: 'customer' } },
      {
        onSuccess: (res) => {
          if (res.user.role === 'customer' && res.needsProfile) {
            setPendingAuth(res);
            setStep('profile');
            toast.success('Email address verified');
            return;
          }

          setAuth(res.token, res.user);
          toast.success('Logged in successfully');
          if (res.user.role === 'admin') setLocation('/admin');
          else if (res.user.role === 'executive') setLocation('/executive');
          else setLocation('/products');
        },
        onError: (err: any) => {
          const message = err?.data?.error || 'Invalid or expired OTP';
          setOtpError(message);
          toast.error(message);
        },
      }
    );
  };

  const onProfileSubmit = (values: z.infer<typeof profileSchema>) => {
    if (!pendingAuth) {
      toast.error('Your verification session has expired. Please start again.');
      setStep('email');
      return;
    }

    updateProfileMutation.mutate(
      { data: values },
      {
        onSuccess: (user) => {
          setAuth(user.token, user.user);
          toast.success(`Welcome, ${user.user.firstName || values.firstName}!`);
          setLocation('/products');
        },
        onError: (err: any) => {
          toast.error(err?.data?.error || 'Could not save your profile');
        },
      }
    );
  };

  const resetToEmail = () => {
    setPendingAuth(null);
    setEmailAddress('');
    setOtpError('');
    profileForm.reset();
    setStep('email');
  };

  const title = step === 'profile' ? 'Complete Your Profile' : t('loginTitle');
  const description = step === 'email'
    ? t('loginSubtitle')
    : step === 'otp'
      ? `Enter the 6-digit code sent to ${emailAddress}`
      : 'Just a few details before your first order';

  return (
    <div className="min-h-screen flex flex-col bg-background relative overflow-hidden">
      {/* Decorative blurred blob */}
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-primary/10 rounded-full blur-[100px] pointer-events-none"></div>
      
      <Navbar />

      <div className="flex-1 flex items-center justify-center p-4 z-10">
        <div className="w-full max-w-md">
        <PageImageBanner src={t('loginImage')} label="Customer sign in" />
        <Card className="w-full border-primary/20 shadow-2xl bg-card/80 backdrop-blur-xl">
          <CardHeader className="text-center space-y-4 pb-8">
            <div className="mx-auto w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center border border-primary/20 mb-2">
              {step === 'email'
                ? <Mail className="h-8 w-8 text-primary" />
                : step === 'otp'
                  ? <ShieldCheck className="h-8 w-8 text-primary" />
                  : <UserRound className="h-8 w-8 text-primary" />}
            </div>
            <CardTitle className="font-serif text-3xl font-bold">{title}</CardTitle>
            <CardDescription className="text-base">{description}</CardDescription>
          </CardHeader>
          <CardContent>
            {step === 'email' ? (
              <Form {...emailForm}>
                <form onSubmit={emailForm.handleSubmit(onEmailSubmit)} className="space-y-6">
                  <FormField
                    control={emailForm.control}
                    name="email"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Email Address</FormLabel>
                        <FormControl>
                          <Input type="email" autoComplete="email" placeholder="you@example.com" className="h-12 text-lg bg-background/50 focus-visible:ring-primary" {...field} />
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
                <form onSubmit={onOtpSubmit} className="space-y-6">
                  <div className="space-y-2">
                    <label htmlFor="customer-otp" className="text-sm font-medium">One-Time Password</label>
                    <Input
                      ref={otpInputRef}
                      id="customer-otp"
                      name="otp"
                      type="text"
                      placeholder="• • • • • •"
                      className="h-14 text-center text-2xl tracking-[0.5em] bg-background/50 focus-visible:ring-primary font-mono"
                      maxLength={6}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      autoFocus
                      aria-label="6-digit one-time password"
                      aria-invalid={Boolean(otpError)}
                      onInput={() => setOtpError('')}
                    />
                    {otpError && (
                      <div className="space-y-2 text-sm font-medium text-destructive" role="alert">
                        <p>{otpError}</p>
                        {otpError.includes('Field Executive Portal') && (
                          <Link href="/executive/login" className="inline-block text-primary underline underline-offset-4">
                            Open Field Executive Portal
                          </Link>
                        )}
                        {otpError.includes('Admin Portal') && (
                          <Link href="/admin/login" className="inline-block text-primary underline underline-offset-4">
                            Open Admin Portal
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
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
                      onClick={resetToEmail}
                    >
                      Change Email Address
                    </Button>
                  </div>
                </form>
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

                  <div className="space-y-2">
                    <label htmlFor="verified-email" className="text-sm font-medium">
                      Verified Email Address
                    </label>
                    <Input
                      id="verified-email"
                      value={emailAddress}
                      readOnly
                      className="h-11 bg-secondary/20 text-muted-foreground"
                    />
                  </div>

                  <FormField
                    control={profileForm.control}
                    name="phone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Mobile Number for Delivery</FormLabel>
                        <FormControl>
                          <div className="relative">
                            <Phone className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                            <Input autoComplete="tel" placeholder="+91 99999 99999" className="h-11 pl-10 bg-background/50 focus-visible:ring-primary" {...field} />
                          </div>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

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
    </div>
  );
}
