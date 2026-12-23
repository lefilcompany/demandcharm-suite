import { LayoutDashboard, Ticket, Building2, Users, CreditCard, MailCheck, BellRing, ScrollText, Rocket, MessageSquareText, Wallet, KeyRound } from "lucide-react";
import { NavLink } from "@/components/NavLink";
import { useLocation } from "react-router-dom";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarHeader,
  useSidebar,
} from "@/components/ui/sidebar";
import logoFull from "@/assets/logo-soma-dark.png";

const navItems = [
  { to: "/admin", icon: LayoutDashboard, label: "Dashboard", end: true },
  { to: "/admin/plans", icon: CreditCard, label: "Planos" },
  { to: "/admin/coupons", icon: Ticket, label: "Cupons" },
  { to: "/admin/teams", icon: Building2, label: "Equipes" },
  { to: "/admin/finance", icon: Wallet, label: "Painel Financeiro" },
  { to: "/admin/users", icon: Users, label: "Usuários" },
  { to: "/admin/integration-keys", icon: KeyRound, label: "Chaves de integração" },
  { to: "/admin/email-test", icon: MailCheck, label: "Teste de e-mail" },
  { to: "/admin/push-test", icon: BellRing, label: "Teste de push" },
  { to: "/admin/email-logs", icon: ScrollText, label: "Logs de e-mail" },
  { to: "/admin/demo-requests", icon: MessageSquareText, label: "Demonstrações" },
  { to: "/admin/releases", icon: Rocket, label: "Aprovar novidades" },
  { to: "/admin/release-test", icon: Rocket, label: "Teste de Release" },
];

export function AdminSidebar() {
  const { state } = useSidebar();
  const collapsed = state === "collapsed";
  const location = useLocation();

  return (
    <Sidebar collapsible="icon" className="left-1 md:left-1.5 top-3 bottom-3 h-auto rounded-xl">
      <SidebarHeader className="p-4 flex items-center justify-center">
        {collapsed ? (
          <img src="/lovable-uploads/8967ad53-156a-4e31-a5bd-b472b7cde839.png" alt="SoMA" className="h-5 w-5 object-scale-down" />
        ) : (
          <img src={logoFull} alt="SoMA" className="h-8 md:h-10 w-auto" />
        )}
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Administração</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map((item) => (
                <SidebarMenuItem key={item.to}>
                  <SidebarMenuButton asChild>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      className="hover:bg-sidebar-accent/50"
                      activeClassName="bg-sidebar-accent text-sidebar-primary font-medium"
                    >
                      <item.icon className="mr-2 h-4 w-4" />
                      {!collapsed && <span>{item.label}</span>}
                    </NavLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
