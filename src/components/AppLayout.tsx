import { ReactNode } from "react";
import { NavLink, Outlet, Navigate } from "react-router-dom";
import {
  Calendar,
  LayoutDashboard,
  MessageSquare,
  Sparkles,
  Settings as SettingsIcon,
  LogOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { useNotifications } from "@/hooks/useNotifications";
import { Button } from "@/components/ui/button";

const items = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/chat", label: "Chat Assistant", icon: MessageSquare },
  { to: "/calendar", label: "Calendar", icon: Calendar },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

export const AppLayout = ({ children }: { children?: ReactNode }) => {
  const { user, loading, signOut } = useAuth();
  useNotifications();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="h-2 w-2 rounded-full bg-primary animate-pulse-soft" />
      </div>
    );
  }
  if (!user) return <Navigate to="/auth" replace />;

  return (
    <div className="min-h-screen bg-background flex relative overflow-hidden">
      {/* Decorative background */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        {/* Soft blobs */}
        <div className="absolute -top-48 -right-48 w-[500px] h-[500px] rounded-full bg-primary opacity-[0.08] blur-3xl animate-blob" />
        <div className="absolute top-1/2 -left-48 w-[420px] h-[420px] rounded-full bg-accent opacity-[0.08] blur-3xl animate-blob-slow delay-2" />
        <div className="absolute -bottom-32 right-1/3 w-[380px] h-[380px] rounded-full bg-primary-glow opacity-[0.07] blur-3xl animate-blob delay-4" />
        <div className="absolute top-1/4 left-1/2 w-[300px] h-[300px] rounded-full bg-accent opacity-[0.06] blur-3xl animate-blob-slow delay-6" />
        <div className="absolute top-[70%] left-[30%] w-[250px] h-[250px] rounded-full bg-primary opacity-[0.05] blur-3xl animate-blob delay-3" />

        {/* Dot pattern */}
        <div className="absolute inset-0 bg-dots opacity-35" />

        {/* Swirling SVG lines */}
        <svg className="absolute inset-0 w-full h-full opacity-[0.08]" xmlns="http://www.w3.org/2000/svg">
          <path d="M-100,200 C100,100 300,400 500,200 S800,100 1100,300 S1400,500 1600,200" fill="none" stroke="hsl(340,72%,62%)" strokeWidth="2" strokeDasharray="2000" strokeDashoffset="2000" style={{animation:"dash 8s linear infinite forwards"}}/>
          <path d="M-100,500 C150,350 350,650 600,400 S900,200 1200,450 S1400,600 1700,350" fill="none" stroke="hsl(280,52%,67%)" strokeWidth="1.5" strokeDasharray="2000" strokeDashoffset="2000" style={{animation:"dash 10s linear 1s infinite forwards"}}/>
          <path d="M200,-50 C300,200 100,400 400,500 S600,700 500,900 S700,1000 600,1100" fill="none" stroke="hsl(340,72%,62%)" strokeWidth="1.5" strokeDasharray="1500" strokeDashoffset="1500" style={{animation:"dash 9s linear 2s infinite forwards"}}/>
          <path d="M800,-50 C900,300 700,500 900,700 S1000,900 850,1100" fill="none" stroke="hsl(280,52%,67%)" strokeWidth="1" strokeDasharray="1500" strokeDashoffset="1500" style={{animation:"dash 11s linear 3s infinite forwards"}}/>
          <path d="M1400,100 C1200,300 1500,500 1300,700 S1100,900 1400,1000" fill="none" stroke="hsl(345,82%,76%)" strokeWidth="1.5" strokeDasharray="1200" strokeDashoffset="1200" style={{animation:"dash 7s linear 4s infinite forwards"}}/>
        </svg>

        {/* Scattered dots */}
        <div className="absolute top-[12%] left-[18%] w-3 h-3 rounded-full bg-primary opacity-20 animate-float delay-1" />
        <div className="absolute top-[25%] left-[45%] w-2 h-2 rounded-full bg-accent opacity-20 animate-float-reverse delay-3" />
        <div className="absolute top-[60%] left-[22%] w-2 h-2 rounded-full bg-primary opacity-15 animate-float delay-5" />
        <div className="absolute top-[80%] left-[55%] w-3 h-3 rounded-full bg-accent opacity-15 animate-float-reverse delay-2" />
        <div className="absolute top-[35%] right-[20%] w-2 h-2 rounded-full bg-primary opacity-20 animate-float delay-4" />
        <div className="absolute top-[75%] right-[12%] w-3 h-3 rounded-full bg-accent opacity-15 animate-float delay-6" />
        <div className="absolute top-[15%] right-[35%] w-2 h-2 rounded-full bg-primary-glow opacity-20 animate-float-reverse delay-1" />

        {/* Floating flowers & sparkles */}
        <div className="absolute top-16 right-[18%] text-3xl opacity-30 animate-float delay-2 select-none">🌸</div>
        <div className="absolute top-[30%] right-[6%] text-3xl opacity-25 animate-float-reverse delay-4 select-none">🌺</div>
        <div className="absolute top-[55%] right-[14%] text-2xl opacity-25 animate-float delay-6 select-none">✨</div>
        <div className="absolute bottom-[28%] right-[30%] text-2xl opacity-20 animate-float delay-1 select-none">🌷</div>
        <div className="absolute bottom-16 right-[18%] text-3xl opacity-25 animate-float-reverse delay-3 select-none">🌸</div>
        <div className="absolute top-[20%] left-[72%] text-2xl opacity-20 animate-float delay-5 select-none">💫</div>
        <div className="absolute bottom-[45%] left-[6%] text-3xl opacity-25 animate-float-reverse delay-2 select-none">🌸</div>
        <div className="absolute bottom-[15%] left-[25%] text-2xl opacity-20 animate-float delay-4 select-none">✨</div>
        <div className="absolute top-[10%] left-[55%] text-3xl opacity-20 animate-float-reverse delay-6 select-none">🌺</div>
        <div className="absolute top-[45%] left-[38%] text-2xl opacity-15 animate-spin-slow select-none">✿</div>
        <div className="absolute bottom-[35%] right-[42%] text-2xl opacity-15 animate-spin-slow delay-4 select-none">✿</div>
        <div className="absolute top-[65%] left-[50%] text-2xl opacity-20 animate-float delay-3 select-none">🌸</div>
        <div className="absolute top-[5%] left-[30%] text-2xl opacity-20 animate-float-reverse delay-5 select-none">🌷</div>
        <div className="absolute top-[80%] right-[5%] text-3xl opacity-20 animate-float delay-8 select-none">🌸</div>
        <div className="absolute top-[38%] right-[28%] text-xl opacity-15 animate-float-reverse delay-1 select-none">🌺</div>
        <div className="absolute bottom-[60%] left-[15%] text-xl opacity-15 animate-float delay-6 select-none">💫</div>
        <div className="absolute top-[25%] left-[10%] text-2xl opacity-15 animate-float-reverse delay-8 select-none">🌸</div>
      </div>
      <aside className="hidden lg:flex flex-col w-64 border-r border-border bg-sidebar/90 backdrop-blur-sm h-screen sticky top-0 px-4 py-6 relative z-10">
        <div className="flex items-center gap-2 px-2 mb-8">
          <div className="h-9 w-9 rounded-xl bg-gradient-primary flex items-center justify-center shadow-glow">
            <Sparkles className="h-5 w-5 text-primary-foreground" />
          </div>
          <div>
            <h1 className="font-bold text-base leading-tight">TimeSense 🌸</h1>
            <p className="text-[10px] text-muted-foreground tracking-wider uppercase">AI Assistant ✨</p>
          </div>
        </div>

        <nav className="flex flex-col gap-1">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-smooth",
                    isActive
                      ? "bg-primary text-primary-foreground shadow-card"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                  )
                }
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </NavLink>
            );
          })}
        </nav>

        <div className="mt-auto space-y-3">
          <div className="rounded-2xl bg-gradient-soft p-4 border border-border/50">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <p className="text-xs font-semibold">🌷 AI Tip</p>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Ask the assistant: "Schedule a 30-min sync with Alex tomorrow morning."
            </p>
          </div>

          <div className="rounded-xl bg-card border border-border p-3 text-xs">
            <p className="font-semibold truncate">{user.email}</p>
            <Button
              variant="ghost"
              size="sm"
              className="w-full mt-2 justify-start text-muted-foreground"
              onClick={signOut}
            >
              <LogOut className="h-3.5 w-3.5 mr-2" /> Sign out
            </Button>
          </div>
        </div>
      </aside>

      <main className="flex-1 px-4 md:px-8 py-6 md:py-8 max-w-[1600px] mx-auto w-full relative z-10">
        {/* Mobile nav */}
        <div className="lg:hidden flex gap-2 overflow-x-auto pb-3 mb-4">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap",
                    isActive ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground",
                  )
                }
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </NavLink>
            );
          })}
        </div>

        {children ?? <Outlet />}
      </main>
    </div>
  );
};
