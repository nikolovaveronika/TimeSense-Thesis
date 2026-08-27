import { TopBar } from "@/components/TopBar";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useEvents } from "@/hooks/useEvents";
import { useGoogleCalendar } from "@/hooks/useGoogleCalendar";
import { LogOut, Mail, Database, Calendar, Unlink, Loader2 } from "lucide-react";

const Settings = () => {
  const { user, signOut } = useAuth();
  const { events } = useEvents();
  const { connected, checking, connect, disconnect } = useGoogleCalendar();

  return (
    <>
      <TopBar subtitle="Settings" />
      <div className="max-w-2xl space-y-6 animate-slide-up">
        <div className="rounded-3xl bg-card border border-border shadow-card p-6">
          <h3 className="font-bold text-lg mb-4">Profile</h3>
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <Mail className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="text-xs text-muted-foreground">Email</p>
                <p className="font-medium text-sm">{user?.email}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Database className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="text-xs text-muted-foreground">Stored events</p>
                <p className="font-medium text-sm">{events.length}</p>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-3xl bg-card border border-border shadow-card p-6">
          <h3 className="font-bold text-lg mb-1">Google Calendar</h3>
          <p className="text-sm text-muted-foreground mb-4">
            Connect your Google Calendar so the assistant can check your real availability and avoid double-booking.
          </p>
          {checking ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Checking connection...
            </div>
          ) : connected ? (
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2 text-sm font-medium text-success">
                <div className="h-2 w-2 rounded-full bg-success" />
                Connected
              </div>
              <Button variant="outline" size="sm" onClick={disconnect}>
                <Unlink className="h-3.5 w-3.5 mr-1.5" />
                Disconnect
              </Button>
            </div>
          ) : (
            <Button onClick={connect} className="bg-gradient-primary">
              <Calendar className="h-4 w-4 mr-2" />
              Connect Google Calendar
            </Button>
          )}
        </div>

        <div className="rounded-3xl bg-card border border-border shadow-card p-6">
          <h3 className="font-bold text-lg mb-2">Preferences</h3>
          <p className="text-sm text-muted-foreground">
            The assistant avoids 12–1 PM (lunch) and prefers your stated time window. Smart reminders are delivered via browser push notifications — allow notifications when prompted.
          </p>
        </div>

        <div className="rounded-3xl bg-card border border-border shadow-card p-6">
          <h3 className="font-bold text-lg mb-2">Session</h3>
          <Button variant="outline" onClick={signOut}>
            <LogOut className="h-4 w-4 mr-2" />
            Sign out
          </Button>
        </div>
      </div>
    </>
  );
};

export default Settings;
