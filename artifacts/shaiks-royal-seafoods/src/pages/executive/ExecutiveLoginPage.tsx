import { usePageContent } from '@/lib/pageContent';
import { PageImageBanner } from '@/components/PageImageBanner';
import React, { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useSendOtp, useVerifyOtp } from '@workspace/api-client-react';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocation } from 'wouter';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Loader2, Truck, Navigation, Mail } from 'lucide-react';
import { useRequireRoleNoAuth } from '@/hooks/useAuthGuard';
import { UserRole } from '@workspace/api-client-react';

const emailSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
});

const otpSchema = z.object({
  otp: z.string().length(6, 'OTP must be 6 digits'),
});

export default function ExecutiveLoginPage() {
  const t = usePageContent();
  useRequireRoleNoAuth(UserRole.executive, '/executive');
  const [, setLocation] = useLocation();
  const { setAuth } = useAuthStore();
  const [step, setStep] = useState<'email' | 'otp'>('email');
  const [emailAddress, setEmailAddress] = useState('');
  const [otpError, setOtpError] = useState('');
  const otpInputRef = useRef<HTMLInputElement>(null);

  const sendOtpMutation = useSendOtp();
  const verifyOtpMutation = useVerifyOtp();

  const emailForm = useForm<z.infer<typeof emailSchema>>({
    resolver: zodResolver(emailSchema),
    defaultValues: { email: '' },
  });

  useEffect(() => {
    if (step === 'otp') {
      otpInputRef.current?.focus();
    }
  }, [step]);

  const onEmailSubmit = (values: z.infer<typeof emailSchema>) => {
    sendOtpMutation.mutate(
      { data: { email: values.email, portal: 'executive' } },
      {
        onSuccess: (res) => {
          setEmailAddress(values.email);
          setStep('otp');
          toast.success(res.message || 'OTP sent successfully');
        },
        onError: (err: any) => toast.error(err?.data?.error || 'Failed to send OTP'),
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
      { data: { email: emailAddress, otp: result.data.otp, portal: 'executive' } },
      {
        onSuccess: (res) => {
          if (res.user.role !== 'executive') {
            toast.error('Access denied. You are not registered as an executive.');
            return;
          }
          setAuth(res.token, res.user);
          toast.success('Logged in successfully');
          setLocation('/executive');
        },
        onError: (err: any) => toast.error(err?.data?.error || 'Invalid OTP'),
      }
    );
  };

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute inset-0 bg-secondary/5 pointer-events-none"></div>
      
      {/* Executive branding line */}
      <div className="absolute top-0 w-full h-1 bg-green-500"></div>

      <Card className="w-full max-w-md border-primary/20 bg-card/90 backdrop-blur-xl shadow-[0_0_40px_rgba(212,175,55,0.05)] relative z-10">
        <PageImageBanner src={t('executiveLoginImage')} label="Executive sign in" className="mx-6 mt-6 mb-0" />
        <CardHeader className="text-center space-y-4 pb-8">
          <div className="mx-auto w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center border border-primary/30 mb-2">
            <Truck className="h-8 w-8 text-primary" />
          </div>
          <CardTitle className="font-serif text-3xl font-bold">{t('executiveLoginTitle')}</CardTitle>
          <CardDescription className="text-base text-muted-foreground">
            {step === 'email' ? t('executiveLoginSubtitle') : `Enter the code sent to ${emailAddress}`}
          </CardDescription>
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
                        <div className="relative">
                          <Mail className="absolute left-3 top-4 h-4 w-4 text-muted-foreground" />
                          <Input type="email" autoComplete="email" placeholder="executive@example.com" className="h-12 pl-10 text-lg bg-background/50 focus-visible:ring-primary" {...field} />
                        </div>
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
                  {sendOtpMutation.isPending ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Navigation className="mr-2 h-5 w-5" />}
                  Request OTP
                </Button>
              </form>
            </Form>
          ) : (
              <form onSubmit={onOtpSubmit} className="space-y-6">
                <div className="space-y-2">
                  <label htmlFor="executive-otp" className="text-sm font-medium">One-Time Password</label>
                  <Input
                    ref={otpInputRef}
                    id="executive-otp"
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
                  {otpError && <p className="text-sm font-medium text-destructive">{otpError}</p>}
                </div>
                <div className="flex flex-col gap-4">
                  <Button 
                    type="submit" 
                    className="w-full h-12 text-lg rounded-xl shadow-[0_0_15px_rgba(212,175,55,0.2)]" 
                    disabled={verifyOtpMutation.isPending}
                  >
                    {verifyOtpMutation.isPending && <Loader2 className="mr-2 h-5 w-5 animate-spin" />}
                    Login to Portal
                  </Button>
                  <Button 
                    type="button" 
                    variant="ghost" 
                    className="text-muted-foreground hover:text-primary"
                    onClick={() => {
                      setOtpError('');
                      setStep('email');
                    }}
                  >
                    Back
                  </Button>
                </div>
              </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
