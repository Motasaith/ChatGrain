import { AccountSettings } from "@/components/app/account-settings";
import { getWorkspaceContext } from "@/lib/auth/workspace";

export default async function AccountPage() {
  const context = await getWorkspaceContext();
  const clerk = process.env.AUTH_PROVIDER === "clerk";
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="page-eyebrow">Account</span>
          <h1>Your account</h1>
          <p>Your profile, sign-in email, password and signed-in devices.</p>
        </div>
      </div>
      {clerk ? (
        <AccountSettings />
      ) : (
        // Local development sign-in has no account to manage.
        <div className="settings-panel">
          <dl className="system-list">
            <div><dt>Name</dt><dd>{context.name}</dd></div>
            <div><dt>Email</dt><dd>{context.email}</dd></div>
          </dl>
        </div>
      )}
    </>
  );
}
