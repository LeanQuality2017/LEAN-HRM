import Link from 'next/link'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ArrowLeft, ShieldAlert } from 'lucide-react'

export default function ForgotPasswordPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <div className="mx-auto w-12 h-12 rounded-lg bg-foreground text-background flex items-center justify-center text-lg font-bold mb-2">
            U
          </div>
          <CardTitle className="text-xl">Password Reset</CardTitle>
          <CardDescription>
            Self-service password reset is disabled.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-2.5 p-3 rounded-lg border bg-muted/40 text-sm text-muted-foreground">
            <ShieldAlert className="h-5 w-5 text-foreground shrink-0 mt-0.5" />
            <span>
              Login accounts and password resets are managed exclusively by the Super Admin. Contact your administrator for assistance.
            </span>
          </div>
          <div className="pt-1 text-center">
            <Link
              href="/login"
              className="inline-flex items-center text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
            >
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              Return to sign in
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
