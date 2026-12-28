import { useState, useEffect } from "react";
import { Switch, Route, Redirect, useLocation } from "wouter";
import AdminLogin from "./AdminLogin";
import AdminLayout from "./AdminLayout";
import RolesPage from "./RolesPage";
import UsersPage from "./UsersPage";
import TiposNegocioPage from "./TiposNegocioPage";
import ClientesPage from "./ClientesPage";
import ClientePropuestasPage from "./ClientePropuestasPage";
import EtapasVentaPage from "./EtapasVentaPage";
import ProductosPage from "./ProductosPage";
import KpisPage from "./KpisPage";
import PipelinePage from "./PipelinePage";
import KpiTrackingPage from "./KpiTrackingPage";
import SecurityPage from "./desk/SecurityPage";
import SmtpSettingsPage from "./desk/SmtpSettingsPage";
import SlaConfigPage from "./desk/SlaConfigPage";
import ImportPage from "./desk/ImportPage";
import SdkPage from "./desk/SdkPage";
import AgentKeysPage from "./desk/AgentKeysPage";
import InstancesPage from "./desk/InstancesPage";
import ReportsPage from "./desk/ReportsPage";
import TicketDashboardPage from "./desk/TicketDashboardPage";
import TimeReportPage from "./desk/TimeReportPage";
import FeaturesPage from "./desk/FeaturesPage";
import ProjectsPage from "./desk/ProjectsPage";
import AvailabilityPage from "./desk/AvailabilityPage";
import SupportCatalogPage from "./desk/SupportCatalogPage";
import TicketsPage from "./desk/TicketsPage";
import TicketDetailPage from "./desk/TicketDetailPage";

export default function AdminApp() {
  const [user, setUser] = useState<any>(null);
  const [checking, setChecking] = useState(true);
  const [location, navigate] = useLocation();

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then((res) => {
        if (res.ok) return res.json();
        throw new Error("Not authenticated");
      })
      .then((data) => setUser(data))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  const handleLogin = (userData: any) => {
    setUser(userData);
    navigate("/roles");
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    setUser(null);
  };

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="animate-spin w-8 h-8 border-4 border-[#00aeef] border-t-transparent rounded-full" />
      </div>
    );
  }

  if (!user) {
    return <AdminLogin onLogin={handleLogin} />;
  }

  return (
    <AdminLayout user={user} onLogout={handleLogout}>
      <Switch>
        <Route path="/soporte/dashboard" component={TicketDashboardPage} />
        <Route path="/soporte/inversion-tiempo" component={TimeReportPage} />
        <Route path="/soporte/tickets/:id">
          {(params) => <TicketDetailPage id={params.id} user={user} />}
        </Route>
        <Route path="/soporte/tickets" component={TicketsPage} />
        <Route path="/soporte/catalogo">
          <SupportCatalogPage user={user} />
        </Route>
        <Route path="/soporte/correo" component={SmtpSettingsPage} />
        <Route path="/soporte/sla" component={SlaConfigPage} />
        <Route path="/soporte/importar" component={ImportPage} />
        <Route path="/soporte/sdk" component={SdkPage} />
        <Route path="/soporte/llaves-agente" component={AgentKeysPage} />
        <Route path="/soporte/instancias" component={InstancesPage} />
        <Route path="/soporte/informes" component={ReportsPage} />
        <Route path="/soporte/funcionalidades" component={FeaturesPage} />
        <Route path="/soporte/proyectos" component={ProjectsPage} />
        <Route path="/soporte/disponibilidad" component={AvailabilityPage} />
        <Route path="/security">
          <SecurityPage user={user} onChanged={(p) => setUser({ ...user, ...p })} />
        </Route>
        <Route path="/pipeline" component={PipelinePage} />
        <Route path="/kpi-tracking" component={KpiTrackingPage} />
        <Route path="/roles" component={RolesPage} />
        <Route path="/users" component={UsersPage} />
        <Route path="/catalogs/tipos-negocio" component={TiposNegocioPage} />
        <Route path="/catalogs/clientes/:id">
          {(params) => <ClientePropuestasPage id={params.id} />}
        </Route>
        <Route path="/catalogs/clientes" component={ClientesPage} />
        <Route path="/catalogs/etapas-venta" component={EtapasVentaPage} />
        <Route path="/catalogs/productos" component={ProductosPage} />
        <Route path="/catalogs/kpis" component={KpisPage} />
        <Route path="/">
          <Redirect to="/roles" />
        </Route>
      </Switch>
    </AdminLayout>
  );
}
