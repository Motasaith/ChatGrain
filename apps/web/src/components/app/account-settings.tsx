"use client";

import { useClerk, useReverification, useUser } from "@clerk/nextjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAskDialog } from "@/components/app/ask-dialog";
import {
  Camera,
  Check,
  KeyRound,
  LoaderCircle,
  LogOut,
  Mail,
  MonitorSmartphone,
  Save,
  Trash2,
  UserRound,
} from "lucide-react";

/**
 * Our own account page, talking to Clerk underneath.
 *
 * Clerk's hosted profile panel works, but it is Clerk's design, Clerk's wording
 * and Clerk's branding inside our product. Each section here is one Clerk call
 * with our styling and our error messages around it. Sensitive changes
 * (password, email) go through `useReverification`, which asks the person to
 * confirm who they are first when their sign-in is old.
 */

/** Clerk errors carry a readable message in `errors[0].longMessage`. */
function clerkMessage(error: unknown, fallback: string) {
  const first = (error as { errors?: Array<{ longMessage?: string; message?: string }> })
    ?.errors?.[0];
  return first?.longMessage || first?.message || fallback;
}

function Status({ busy, done, error }: { busy?: boolean; done?: string; error?: string }) {
  if (busy) return <span className="account-status"><LoaderCircle className="spin" size={13} /> Saving</span>;
  if (error) return <span className="account-status is-error" role="alert">{error}</span>;
  if (done) return <span className="account-status"><Check size={13} /> {done}</span>;
  return null;
}

export function AccountSettings() {
  const { isLoaded, user } = useUser();
  if (!isLoaded) {
    return <div className="settings-panel account-loading"><LoaderCircle className="spin" size={16} /> Loading your account</div>;
  }
  if (!user) return null;
  return (
    <div className="account-grid">
      <ProfileSection />
      <EmailSection />
      <PasswordSection />
      <SessionsSection />
    </div>
  );
}

function ProfileSection() {
  const { user } = useUser();
  const [firstName, setFirstName] = useState(user?.firstName ?? "");
  const [lastName, setLastName] = useState(user?.lastName ?? "");
  const [state, setState] = useState<{ busy?: boolean; done?: string; error?: string }>({});
  const fileInput = useRef<HTMLInputElement>(null);
  if (!user) return null;

  async function saveName(event: React.FormEvent) {
    event.preventDefault();
    if (!user) return;
    setState({ busy: true });
    try {
      await user.update({ firstName: firstName.trim(), lastName: lastName.trim() });
      setState({ done: "Saved" });
    } catch (error) {
      setState({ error: clerkMessage(error, "Your name could not be saved.") });
    }
  }

  async function uploadPhoto(file: File | undefined) {
    if (!user || !file) return;
    if (file.size > 10 * 1024 * 1024) {
      setState({ error: "Choose an image under 10 MB." });
      return;
    }
    setState({ busy: true });
    try {
      await user.setProfileImage({ file });
      setState({ done: "Photo updated" });
    } catch (error) {
      setState({ error: clerkMessage(error, "The photo could not be uploaded.") });
    }
  }

  async function removePhoto() {
    if (!user) return;
    setState({ busy: true });
    try {
      await user.setProfileImage({ file: null });
      setState({ done: "Photo removed" });
    } catch (error) {
      setState({ error: clerkMessage(error, "The photo could not be removed.") });
    }
  }

  const initials = `${user.firstName?.[0] ?? ""}${user.lastName?.[0] ?? ""}`.toUpperCase() || "?";

  return (
    <form className="settings-panel" onSubmit={saveName}>
      <div className="panel-heading"><div><h2><UserRound size={16} /> Profile</h2><p>How your name and photo appear in the dashboard.</p></div></div>
      <div className="account-photo-row">
        {user.hasImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="account-photo" src={user.imageUrl} alt="" />
        ) : (
          <span className="account-photo account-photo-initials">{initials}</span>
        )}
        <div>
          <button type="button" className="app-secondary-button" onClick={() => fileInput.current?.click()}>
            <Camera size={14} /> {user.hasImage ? "Change photo" : "Upload photo"}
          </button>
          {user.hasImage ? (
            <button type="button" className="account-text-button" onClick={removePhoto}>Remove</button>
          ) : null}
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(event) => {
              void uploadPhoto(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>
      </div>
      <div className="account-two-col">
        <label className="field"><span>First name</span><input maxLength={60} value={firstName} onChange={(event) => setFirstName(event.target.value)} /></label>
        <label className="field"><span>Last name</span><input maxLength={60} value={lastName} onChange={(event) => setLastName(event.target.value)} /></label>
      </div>
      <div className="settings-save-row">
        <Status {...state} />
        <button className="app-primary-button" disabled={state.busy}><Save size={14} /> Save profile</button>
      </div>
    </form>
  );
}

function EmailSection() {
  const { user } = useUser();
  const [adding, setAdding] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [state, setState] = useState<{ busy?: boolean; done?: string; error?: string }>({});
  const { ask, dialog } = useAskDialog();

  const createEmail = useReverification((email: string) =>
    user!.createEmailAddress({ email }),
  );
  const makePrimary = useReverification((id: string) =>
    user!.update({ primaryEmailAddressId: id }),
  );
  if (!user) return null;

  async function startAdd(event: React.FormEvent) {
    event.preventDefault();
    setState({ busy: true });
    try {
      const created = await createEmail(newEmail.trim());
      if (!created) {
        setState({});
        return;
      }
      await created.prepareVerification({ strategy: "email_code" });
      setPendingId(created.id);
      setState({ done: `We sent a code to ${created.emailAddress}` });
    } catch (error) {
      setState({ error: clerkMessage(error, "That email could not be added.") });
    }
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    const address = user?.emailAddresses.find((entry) => entry.id === pendingId);
    if (!address) return;
    setState({ busy: true });
    try {
      await address.attemptVerification({ code: code.trim() });
      await user?.reload();
      setPendingId(null);
      setAdding(false);
      setNewEmail("");
      setCode("");
      setState({ done: "Email verified. You can now make it your main email." });
    } catch (error) {
      setState({ error: clerkMessage(error, "That code did not work. Check it and try again.") });
    }
  }

  async function setPrimary(id: string) {
    setState({ busy: true });
    try {
      await makePrimary(id);
      setState({ done: "Main email changed" });
    } catch (error) {
      setState({ error: clerkMessage(error, "The main email could not be changed.") });
    }
  }

  async function remove(id: string) {
    const address = user?.emailAddresses.find((entry) => entry.id === id);
    if (!address) return;
    const confirmed = await ask({
      title: `Remove ${address.emailAddress}?`,
      body: "You will no longer be able to sign in with this email. You can add it again later.",
      confirmLabel: "Remove email",
      danger: true,
    });
    if (confirmed === null) return;
    setState({ busy: true });
    try {
      await address.destroy();
      await user?.reload();
      setState({ done: "Email removed" });
    } catch (error) {
      setState({ error: clerkMessage(error, "That email could not be removed.") });
    }
  }

  return (
    <section className="settings-panel">
      {dialog}
      <div className="panel-heading"><div><h2><Mail size={16} /> Email</h2><p>Your main email is where sign-in links, alerts and receipts go.</p></div></div>
      <ul className="account-list">
        {user.emailAddresses.map((address) => {
          const primary = address.id === user.primaryEmailAddressId;
          const verified = address.verification?.status === "verified";
          return (
            <li key={address.id}>
              <span>
                <b>{address.emailAddress}</b>
                <small>{primary ? "Main email" : verified ? "Verified" : "Not verified"}</small>
              </span>
              {!primary ? (
                <span className="account-row-actions">
                  {verified ? (
                    <button type="button" className="account-text-button" onClick={() => setPrimary(address.id)}>Make main</button>
                  ) : null}
                  <button type="button" className="account-icon-button" aria-label={`Remove ${address.emailAddress}`} onClick={() => remove(address.id)}><Trash2 size={14} /></button>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {pendingId ? (
        <form className="account-inline-form" onSubmit={verify}>
          <label className="field"><span>Verification code</span><input inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(event) => setCode(event.target.value)} required /></label>
          <button className="app-primary-button" disabled={state.busy}>Verify</button>
        </form>
      ) : adding ? (
        <form className="account-inline-form" onSubmit={startAdd}>
          <label className="field"><span>New email</span><input type="email" value={newEmail} onChange={(event) => setNewEmail(event.target.value)} required /></label>
          <button className="app-primary-button" disabled={state.busy}>Send code</button>
          <button type="button" className="account-text-button" onClick={() => { setAdding(false); setState({}); }}>Cancel</button>
        </form>
      ) : (
        <button type="button" className="app-secondary-button" onClick={() => setAdding(true)}>Add an email</button>
      )}
      <div className="settings-save-row"><Status {...state} /></div>
    </section>
  );
}

function PasswordSection() {
  const { user } = useUser();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [state, setState] = useState<{ busy?: boolean; done?: string; error?: string }>({});
  const updatePassword = useReverification(
    (params: { currentPassword?: string; newPassword: string; signOutOfOtherSessions: boolean }) =>
      user!.updatePassword(params),
  );
  if (!user) return null;
  const hasPassword = user.passwordEnabled;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (next !== confirm) {
      setState({ error: "The two new passwords do not match." });
      return;
    }
    setState({ busy: true });
    try {
      await updatePassword({
        ...(hasPassword ? { currentPassword: current } : {}),
        newPassword: next,
        signOutOfOtherSessions: signOutOthers,
      });
      setCurrent("");
      setNext("");
      setConfirm("");
      setState({ done: hasPassword ? "Password changed" : "Password set" });
    } catch (error) {
      setState({ error: clerkMessage(error, "The password could not be changed.") });
    }
  }

  return (
    <form className="settings-panel" onSubmit={submit}>
      <div className="panel-heading"><div><h2><KeyRound size={16} /> Password</h2><p>{hasPassword ? "Change the password you sign in with." : "You sign in with Google or an email link. Set a password to sign in with it too."}</p></div></div>
      {hasPassword ? (
        <label className="field"><span>Current password</span><input type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} required /></label>
      ) : null}
      <div className="account-two-col">
        <label className="field"><span>New password</span><input type="password" autoComplete="new-password" minLength={8} value={next} onChange={(event) => setNext(event.target.value)} required /></label>
        <label className="field"><span>Repeat new password</span><input type="password" autoComplete="new-password" minLength={8} value={confirm} onChange={(event) => setConfirm(event.target.value)} required /></label>
      </div>
      <label className="account-check"><input type="checkbox" checked={signOutOthers} onChange={(event) => setSignOutOthers(event.target.checked)} /> Sign out of all other devices</label>
      <div className="settings-save-row">
        <Status {...state} />
        <button className="app-primary-button" disabled={state.busy}><Save size={14} /> {hasPassword ? "Change password" : "Set password"}</button>
      </div>
    </form>
  );
}

type SessionRow = {
  id: string;
  current: boolean;
  label: string;
  where: string;
  lastActive: Date;
  revoke: () => Promise<unknown>;
};

function SessionsSection() {
  const { user } = useUser();
  const { session: currentSession, signOut } = useClerk();
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const list = await user.getSessions();
      setSessions(
        list.map((entry) => {
          const activity = entry.latestActivity;
          const browser = [activity?.browserName, activity?.browserVersion].filter(Boolean).join(" ");
          const device = activity?.deviceType || (activity?.isMobile ? "Phone" : "Computer");
          return {
            id: entry.id,
            current: entry.id === currentSession?.id,
            label: [device, browser].filter(Boolean).join(", "),
            where: [activity?.city, activity?.country].filter(Boolean).join(", "),
            lastActive: entry.lastActiveAt,
            revoke: () => entry.revoke(),
          };
        }),
      );
    } catch (failure) {
      setError(clerkMessage(failure, "Your devices could not be loaded."));
    }
  }, [user, currentSession?.id]);

  useEffect(() => {
    // Loaded once on mount; the list is a snapshot, refreshed after a revoke.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function revoke(row: SessionRow) {
    try {
      await row.revoke();
      await load();
    } catch (failure) {
      setError(clerkMessage(failure, "That device could not be signed out."));
    }
  }

  return (
    <section className="settings-panel">
      <div className="panel-heading"><div><h2><MonitorSmartphone size={16} /> Signed-in devices</h2><p>Sign out anywhere you do not recognise.</p></div></div>
      {sessions === null && !error ? <p className="account-muted"><LoaderCircle className="spin" size={13} /> Loading</p> : null}
      <ul className="account-list">
        {(sessions ?? []).map((row) => (
          <li key={row.id}>
            <span>
              <b>{row.label || "Unknown device"}{row.current ? " (this device)" : ""}</b>
              <small>{[row.where, `active ${row.lastActive.toLocaleString()}`].filter(Boolean).join(" · ")}</small>
            </span>
            {row.current ? (
              <button type="button" className="account-text-button" onClick={() => signOut({ redirectUrl: "/" })}><LogOut size={13} /> Sign out</button>
            ) : (
              <button type="button" className="account-text-button" onClick={() => revoke(row)}>Sign out</button>
            )}
          </li>
        ))}
      </ul>
      {error ? <p className="account-status is-error" role="alert">{error}</p> : null}
    </section>
  );
}
