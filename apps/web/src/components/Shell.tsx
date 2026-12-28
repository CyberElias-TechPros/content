import { useEffect, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  AppBar, Avatar, Badge, Box, BottomNavigation, BottomNavigationAction, Button, Container,
  Divider, Drawer, IconButton, LinearProgress, List, ListItemButton, ListItemIcon, ListItemText,
  Menu, MenuItem, Stack, TextField, Toolbar, Tooltip, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import HomeIcon from "@mui/icons-material/Home";
import GroupsIcon from "@mui/icons-material/Groups";
import SchoolIcon from "@mui/icons-material/School";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import SportsEsportsIcon from "@mui/icons-material/SportsEsports";
import FolderSpecialIcon from "@mui/icons-material/FolderSpecial";
import NotificationsIcon from "@mui/icons-material/Notifications";
import SearchIcon from "@mui/icons-material/Search";
import PersonIcon from "@mui/icons-material/Person";
import ShieldIcon from "@mui/icons-material/Shield";
import MenuIcon from "@mui/icons-material/Menu";
import LogoutIcon from "@mui/icons-material/Logout";
import { useQuery } from "@tanstack/react-query";
import { LEVELS, levelForXp } from "@createsphere/shared-config";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";

const NAV_ITEMS = [
  { label: "Home", path: "/home", icon: <HomeIcon /> },
  { label: "Community", path: "/community", icon: <GroupsIcon /> },
  { label: "Learn", path: "/learn", icon: <SchoolIcon /> },
  { label: "Studio", path: "/studio", icon: <AutoAwesomeIcon /> },
  { label: "Play", path: "/play", icon: <SportsEsportsIcon /> },
  { label: "Resources", path: "/resources", icon: <FolderSpecialIcon /> },
];

export default function Shell() {
  const { me, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);

  const { data: notif } = useQuery({
    queryKey: ["notifications", "unread"],
    queryFn: () => api.notifications() as Promise<{ items: unknown[]; unreadCount: number }>,
    refetchInterval: 60_000,
  });

  const isModerator = me?.role === "admin" || me?.role === "moderator";
  const { data: queue } = useQuery({
    queryKey: ["admin", "queue"],
    queryFn: () => api.adminQueue() as Promise<{ total: number }>,
    // Only ask when the answer is allowed; a member requesting this would get a 403 every minute.
    enabled: isModerator,
    refetchInterval: 120_000,
  });
  const queueTotal = queue?.total ?? 0;

  const totalXp = me?.total_xp ?? 0;
  const info = levelForXp(totalXp);
  const current = LEVELS.find((l) => l.level === info.level)!;
  const next = LEVELS.find((l) => l.level === info.level + 1);
  const pct = next ? Math.min(100, ((totalXp - current.xpRequired) / (next.xpRequired - current.xpRequired)) * 100) : 100;

  const mobileNav = [...NAV_ITEMS.slice(0, 3), { label: "Profile", path: "/profile", icon: <PersonIcon /> }];

  // Client-side navigation replaces the page without a reload, so focus and announcement have to be managed.
  const routeAnnouncement = useRef<HTMLDivElement>(null);
  useEffect(() => {
    routeAnnouncement.current?.focus();
  }, [location.pathname]);

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default" }}>
      {/*
        Skip link: the first tab stop on every page. Keyboard and screen-reader users should not have to tab
        through a full navigation bar to reach the content on every single navigation.
      */}
      <Box
        component="a"
        href="#main-content"
        sx={{
          position: "absolute", left: -9999, top: 8, zIndex: 2000,
          bgcolor: "primary.main", color: "#fff", px: 2, py: 1, borderRadius: 1, fontWeight: 700,
          "&:focus": { left: 8 },
        }}
      >
        Skip to content
      </Box>
      <AppBar position="sticky" component="header" elevation={0} sx={{ bgcolor: "rgba(255,255,255,0.9)", backdropFilter: "blur(12px)", color: "text.primary", borderBottom: "1px solid #eceef4" }}>
        <Container maxWidth="lg">
          <Toolbar disableGutters sx={{ gap: 1, minHeight: 64 }}>
            {/* Search is a page, not a dropdown: results need room, and a shared URL (?q=) is worth having. */}
            {!isMobile && (
              <TextField
                size="small"
                placeholder="Search…"
                onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                  if (e.key === "Enter") {
                    const value = e.currentTarget.value.trim();
                    if (value.length >= 2) navigate(`/search?q=${encodeURIComponent(value)}`);
                  }
                }}
                inputProps={{ "aria-label": "Search CreateSphere" }}
                sx={{ width: 240, mr: 1, "& .MuiOutlinedInput-root": { bgcolor: "action.hover" } }}
              />
            )}
            {isMobile && (
              <IconButton edge="start" onClick={() => navigate("/search")} aria-label="Search">
                <SearchIcon />
              </IconButton>
            )}
            {isMobile && (
              <IconButton edge="start" onClick={() => setDrawerOpen(true)} aria-label="Open navigation">
                <MenuIcon />
              </IconButton>
            )}
            <Stack direction="row" alignItems="center" spacing={1} sx={{ cursor: "pointer", mr: 2 }} onClick={() => navigate("/home")}>
              <Box sx={{ width: 32, height: 32, borderRadius: "10px", background: "linear-gradient(135deg,#5b4bdb,#00b8a9)", display: "grid", placeItems: "center", color: "#fff", fontWeight: 800, fontSize: 15 }}>C</Box>
              <Typography sx={{ fontWeight: 800, letterSpacing: "-0.02em", display: { xs: "none", sm: "block" } }}>CreateSphere</Typography>
            </Stack>

            {!isMobile && (
              <Stack direction="row" spacing={0.5} sx={{ flex: 1 }}>
                {NAV_ITEMS.map((item) => {
                  const active = location.pathname.startsWith(item.path);
                  return (
                    <Button key={item.path} onClick={() => navigate(item.path)} size="small"
                      sx={{ color: active ? "primary.main" : "text.secondary", bgcolor: active ? "rgba(91,75,219,0.08)" : "transparent", px: 1.5 }}>
                      {item.label}
                    </Button>
                  );
                })}
              </Stack>
            )}

            <Box sx={{ flex: 1, display: { md: "none" } }} />

            <Tooltip title={`Level ${info.level} · ${info.name} — ${totalXp} XP`}>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mr: 1, px: 1.2, py: 0.5, borderRadius: 99, bgcolor: "rgba(91,75,219,0.07)" }}>
                <Typography sx={{ fontSize: 12, fontWeight: 800, color: "primary.main" }}>Lv {info.level}</Typography>
                <LinearProgress variant="determinate" value={pct} sx={{ width: 48, height: 5, borderRadius: 99 }} />
                <Typography sx={{ fontSize: 11, fontWeight: 700, color: "text.secondary" }}>{totalXp} XP</Typography>
              </Stack>
            </Tooltip>

            <Tooltip title="Notifications">
              <IconButton onClick={() => navigate("/notifications")} aria-label="Notifications">
                <Badge badgeContent={notif?.unreadCount ?? 0} color="error" max={99}>
                  <NotificationsIcon />
                </Badge>
              </IconButton>
            </Tooltip>

            <IconButton onClick={(e) => setAnchor(e.currentTarget)} aria-label="Account menu" sx={{ p: 0.5 }}>
              <Avatar src={me?.avatar_key ?? undefined} sx={{ width: 34, height: 34, bgcolor: "primary.main", fontSize: 14, fontWeight: 700 }}>
                {(me?.display_name ?? me?.username ?? "?").slice(0, 1).toUpperCase()}
              </Avatar>
            </IconButton>
            <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
              <MenuItem onClick={() => { setAnchor(null); navigate("/profile"); }}><PersonIcon fontSize="small" sx={{ mr: 1 }} /> My profile</MenuItem>
              {isModerator && (
                <MenuItem onClick={() => { setAnchor(null); navigate("/admin"); }}>
                  {/* The number, not just the door. A queue nobody is reminded of is a queue that grows, and a
                      new member's first post sitting in it for a week is why they never come back. */}
                  <Badge badgeContent={queueTotal} color="error" max={99} sx={{ mr: 1 }}>
                    <ShieldIcon fontSize="small" />
                  </Badge>
                  Moderation & admin
                  {queueTotal > 0 && (
                    <Typography component="span" sx={{ ml: 1, fontSize: 13, color: "text.secondary" }}>
                      {queueTotal} waiting
                    </Typography>
                  )}
                </MenuItem>
              )}
              <Divider />
              <MenuItem onClick={async () => { setAnchor(null); await logout(); navigate("/"); }}>
                <LogoutIcon fontSize="small" sx={{ mr: 1 }} /> Sign out
              </MenuItem>
            </Menu>
          </Toolbar>
        </Container>
      </AppBar>

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)}>
        <Box sx={{ width: 260, pt: 2 }} role="navigation">
          <Typography sx={{ px: 2, pb: 1, fontWeight: 800 }}>CreateSphere</Typography>
          <List>
            {NAV_ITEMS.map((item) => (
              <ListItemButton key={item.path} selected={location.pathname.startsWith(item.path)}
                onClick={() => { navigate(item.path); setDrawerOpen(false); }}>
                <ListItemIcon>{item.icon}</ListItemIcon>
                <ListItemText primary={item.label} />
              </ListItemButton>
            ))}
          </List>
        </Box>
      </Drawer>

      <div
        ref={routeAnnouncement}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}
      >
        {location.pathname.replace(/\//g, " ").trim() || "home"}
      </div>
      <Container
        component="main"
        id="main-content"
        maxWidth="lg"
        sx={{ py: { xs: 2, md: 3 }, pb: { xs: 10, md: 3 } }}
      >
        <Outlet />
      </Container>

      {isMobile && (
        <BottomNavigation
          showLabels
          value={mobileNav.findIndex((n) => location.pathname.startsWith(n.path))}
          onChange={(_, idx) => navigate(mobileNav[idx].path)}
          sx={{ position: "fixed", bottom: 0, left: 0, right: 0, borderTop: "1px solid #eceef4", zIndex: 1200 }}
        >
          {mobileNav.map((item) => (
            <BottomNavigationAction key={item.path} label={item.label} icon={item.icon} />
          ))}
        </BottomNavigation>
      )}
    </Box>
  );
}
