import { Suspense } from 'react';
import { ResetForm } from '@/components/ResetForms';

export const metadata = { title: 'Choose a new password', referrer: 'no-referrer' };

export default function Page() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
