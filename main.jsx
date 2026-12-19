
import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  useMapEvents
} from 'react-leaflet';
import L from 'leaflet';
import { createClient } from '@supabase/supabase-js';
import 'leaflet/dist/leaflet.css';
import './style.css';

// SUPABASE
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const db = url && key ? createClient(url, key) : null;

// CONFIGURACIÓN DEL MAPA GTA V
const bounds = [[0, 0], [8192, 8192]];
const TILE_URL = 'https://viruxe.github.io/gtav-map-tiles';

// SISTEMA DE COORDENADAS GTA V
const GTA_CRS = L.extend({}, L.CRS.Simple, {
  transformation: new L.Transformation(1 / 32, 0, 1 / 32, 0)
});

// ICONOS DE HIDRANTES SEGÚN SU ESTADO
const createHydrantIcon = (color) => L.divIcon({
  className: 'hydrant-pin',
  html: `<span style="
    background-color: ${color};
    color: white;
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    border: 2px solid white;
    box-shadow: 0 1px 5px rgba(0,0,0,0.6);
    font-size: 17px;
  ">✚</span>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16]
});

const getHydrantIcon = (status) => {
  switch (status) {
    case 'operational':
      return createHydrantIcon('#22c55e');

    case 'damaged':
      return createHydrantIcon('#eab308');

    case 'out_of_service':
      return createHydrantIcon('#ef4444');

    default:
      return createHydrantIcon('#22c55e');
  }
};

// COLOR DE LA BOLITA DEL INVENTARIO
const getStatusColor = (status) => {
  switch (status) {
    case 'operational':
      return '#22c55e';

    case 'damaged':
      return '#eab308';

    case 'out_of_service':
      return '#ef4444';

    default:
      return '#22c55e';
  }
};

// CAPTURA DE CLICS EN EL MAPA
function ClickCapture({ enabled, onPick }) {
  useMapEvents({
    click(e) {
      if (enabled) {
        onPick({
          x: e.latlng.lng,
          y: e.latlng.lat
        });
      }
    }
  });

  return null;
}

function App() {
  const [items, setItems] = useState([]);
  const [filter, setFilter] = useState('');
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState(null);
  const [mapStyle, setMapStyle] = useState('atlas');

  const [form, setForm] = useState({
    code: '',
    zone: '',
    status: 'operational',
    notes: ''
  });

  const [notice, setNotice] = useState('');
  const [admin, setAdmin] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const configured = Boolean(db);

  // CARGAR HIDRANTES
  async function load() {
    if (!db) return;

    const { data, error } = await db
      .from('hydrants')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      setNotice(`Error cargando hidrantes: ${error.message}`);
    } else {
      setItems(data || []);
    }
  }

  // COMPROBAR PERMISOS DE ADMINISTRADOR
  async function refreshAdmin(session) {
    if (!db || !session?.user) {
      setAdmin(false);
      return;
    }

    const { data, error } = await db.rpc('is_hydrant_admin');

    setAdmin(!error && data === true);
  }

  // INICIALIZACIÓN Y SINCRONIZACIÓN
  useEffect(() => {
    if (!db) return;

    load();

    db.auth.getSession().then(({ data }) =>
      refreshAdmin(data.session)
    );

    const { data: authListener } = db.auth.onAuthStateChange(
      (_event, session) => refreshAdmin(session)
    );

    const channel = db
      .channel('hydrants-live')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'hydrants'
        },
        load
      )
      .subscribe();

    return () => {
      authListener.subscription.unsubscribe();
      db.removeChannel(channel);
    };
  }, []);

  // FILTRO DE HIDRANTES
  const visible = useMemo(
    () =>
      items.filter(x =>
        `${x.code || ''} ${x.zone || ''} ${x.status || ''} ${x.notes || ''}`
          .toLowerCase()
          .includes(filter.toLowerCase())
      ),
    [items, filter]
  );

  // REGISTRAR HIDRANTE
  async function submit(e) {
    e.preventDefault();

    if (!picked || !db) return;

    setBusy(true);

    const { error } = await db.from('hydrants').insert({
      ...form,
      x: picked.x,
      y: picked.y,
      z: 0
    });

    setBusy(false);

    if (error) {
      setNotice(`No se pudo guardar: ${error.message}`);
      return;
    }

    setNotice('Hidrante registrado correctamente.');

    setForm({
      code: '',
      zone: '',
      status: 'operational',
      notes: ''
    });

    setPicked(null);
    setAdding(false);
    load();
  }

  // INICIAR SESIÓN ADMINISTRADOR
  async function login(e) {
    e.preventDefault();

    if (!db) return;

    setBusy(true);

    const { error } = await db.auth.signInWithPassword({
      email,
      password
    });

    setBusy(false);

    if (error) {
      setNotice(`No se pudo iniciar sesión: ${error.message}`);
      return;
    }

    const { data: isAdmin, error: roleError } =
      await db.rpc('is_hydrant_admin');

    setAdmin(!roleError && isAdmin === true);

    if (!roleError && isAdmin === true) {
      setAdminOpen(false);
      setNotice('Sesión de administrador iniciada.');
    } else {
      setNotice(
        'La cuenta ha iniciado sesión, pero no tiene permisos de administrador.'
      );
    }

    setPassword('');
  }

  // CERRAR SESIÓN
  async function logout() {
    await db.auth.signOut();
    setAdmin(false);
    setNotice('Sesión de administrador cerrada.');
  }

  // ELIMINAR HIDRANTE
  async function remove(id) {
    if (!admin || !window.confirm('¿Eliminar este hidrante?')) return;

    const { error } = await db
      .from('hydrants')
      .delete()
      .eq('id', id);

    setNotice(
      error
        ? `No se pudo eliminar: ${error.message}`
        : 'Registro eliminado.'
    );

    load();
  }

  // CAMBIAR ESTADO
  async function changeStatus(id, status) {
    if (!admin) return;

    const { error } = await db
      .from('hydrants')
      .update({ status })
      .eq('id', id);

    setNotice(
      error
        ? `No se pudo actualizar: ${error.message}`
        : 'Estado actualizado.'
    );

    load();
  }

  return (
    <div className="app">

      {/* CABECERA */}
      <header>
        <div className="brand">
          <div className="crest">✚</div>

          <div>
            <h1>
              SAFD <span>HYDRANT MAP</span>
            </h1>
            <small>
              LOS SANTOS FIRE DEPARTMENT · SAN ANDREAS
            </small>
          </div>
        </div>

        <div className="head-actions">
          <span className="online">
            <i />
            {configured
              ? 'BASE DE DATOS CONFIGURADA'
              : 'FALTA CONFIGURACIÓN'}
          </span>

          {admin ? (
            <button className="admin-btn" onClick={logout}>
              CERRAR SESIÓN ADMIN
            </button>
          ) : (
            <button
              className="admin-btn"
              onClick={() => setAdminOpen(true)}
            >
              ADMINISTRACIÓN
            </button>
          )}
        </div>
      </header>

      {/* BARRA DE HERRAMIENTAS */}
      <section className="toolbar">
        <div>
          <b>MAPA OPERATIVO</b>
          <small>LOS SANTOS & BLAINE COUNTY</small>
        </div>

        <input
          value={filter}
          onChange={e => setFilter(e.target.value)}
          placeholder="Buscar por ID, zona o estado…"
        />

        <button
          className={adding ? 'cancel' : 'add'}
          onClick={() => {
            setAdding(!adding);
            setPicked(null);
          }}
        >
          {adding ? 'Cancelar' : '＋ Añadir hidrante'}
        </button>
      </section>

      {adding && (
        <div className="instruction">
          Haz clic en el mapa para señalar la ubicación del hidrante.
          Después completa su ficha.
        </div>
      )}

      {/* MAPA E INVENTARIO */}
      <main>
        <div className="map-wrap">

          {/* SELECTOR DE MAPA */}
          <div className="map-controls">
            <button
              className={mapStyle === 'atlas' ? 'active' : ''}
              onClick={() => setMapStyle('atlas')}
            >
              ATLAS
            </button>

            <button
              className={mapStyle === 'satelite' ? 'active' : ''}
              onClick={() => setMapStyle('satelite')}
            >
              SATÉLITE
            </button>

            <button
              className={mapStyle === 'grid' ? 'active' : ''}
              onClick={() => setMapStyle('grid')}
            >
              GRID
            </button>
          </div>

          {/* MAPA GTA V */}
          <MapContainer
            crs={GTA_CRS}
            bounds={bounds}
            minZoom={0}
            maxZoom={5}
            zoom={0}
            maxBounds={bounds}
            maxBoundsViscosity={0.8}
            scrollWheelZoom={true}
          >
            <TileLayer
              key={mapStyle}
              url={`${TILE_URL}/${mapStyle}/{z}/{x}-{y}.webp`}
              minZoom={0}
              maxZoom={5}
              noWrap={true}
              bounds={bounds}
            />

            <ClickCapture
              enabled={adding}
              onPick={setPicked}
            />

            {/* MARCADORES CON COLORES DINÁMICOS */}
            {visible.map(x => (
              <Marker
                key={x.id}
                position={[x.y, x.x]}
                icon={getHydrantIcon(x.status)}
              >
                <Popup>
                  <strong>{x.code || 'Hidrante'}</strong>
                  <br />
                  {x.zone}
                  <br />
                  Estado: {
                    x.status === 'operational'
                      ? 'Operativo'
                      : x.status === 'damaged'
                        ? 'Revisión necesaria'
                        : x.status === 'out_of_service'
                          ? 'Fuera de servicio'
                          : x.status
                  }
                  <br />
                  {x.notes}
                  <br />

                  {admin && (
                    <>
                      <label>
                        Modificar estado

                        <select
                          value={x.status}
                          onChange={e =>
                            changeStatus(x.id, e.target.value)
                          }
                        >
                          <option value="operational">
                            Operativo
                          </option>

                          <option value="damaged">
                            Revisión necesaria
                          </option>

                          <option value="out_of_service">
                            Fuera de servicio
                          </option>
                        </select>
                      </label>

                      <button onClick={() => remove(x.id)}>
                        Eliminar registro
                      </button>
                    </>
                  )}
                </Popup>
              </Marker>
            ))}
          </MapContainer>

          {!configured && (
            <div className="setup-note">
              MAPA EN MODO PREPARACIÓN

              <span>
                Configura las variables de Supabase para activar
                los registros compartidos.
              </span>
            </div>
          )}
        </div>

        {/* INVENTARIO */}
        <aside>
          <div className="panel-title">
            INVENTARIO <span>{visible.length}</span>
          </div>

          <p className="muted">
            HIDRANTES REGISTRADOS
          </p>

          {visible.length === 0 ? (
            <div className="empty">
              ✚

              <p>Aún no hay hidrantes registrados.</p>

              <small>Los registros aparecerán aquí.</small>
            </div>
          ) : (
            visible.map(x => (
              <article className="record" key={x.id}>
                <div className="record-icon">✚</div>

                <div>
                  <b>{x.code || 'Hidrante sin ID'}</b>

                  <small>
                    {x.zone || 'Zona sin especificar'} ·{' '}
                    {x.status === 'operational'
                      ? 'Operativo'
                      : x.status === 'damaged'
                        ? 'Revisión necesaria'
                        : x.status === 'out_of_service'
                          ? 'Fuera de servicio'
                          : 'Estado desconocido'}
                  </small>
                </div>

                <span
                  className="dot"
                  style={{
                    backgroundColor: getStatusColor(x.status),
                    boxShadow: `0 0 8px ${getStatusColor(x.status)}`
                  }}
                />
              </article>
            ))
          )}

          {/* LEYENDA */}
          <div className="legend">
            <b>ESTADO</b>

            <p>
              <i className="green" /> Operativo
            </p>

            <p>
              <i className="yellow" /> Revisión necesaria
            </p>

            <p>
              <i className="red" /> Fuera de servicio
            </p>
          </div>
        </aside>
      </main>

      {/* MODAL NUEVO HIDRANTE */}
      {picked && adding && (
        <div className="modal-back">
          <form className="modal" onSubmit={submit}>
            <button
              type="button"
              className="x"
              onClick={() => setPicked(null)}
            >
              ×
            </button>

            <h2>NUEVO HIDRANTE</h2>

            <p className="muted">
              Punto seleccionado en el mapa.
            </p>

            <label>
              Identificador

              <input
                required
                value={form.code}
                onChange={e =>
                  setForm({ ...form, code: e.target.value })
                }
                placeholder="Ej. H-001"
              />
            </label>

            <label>
              Zona / distrito

              <input
                required
                value={form.zone}
                onChange={e =>
                  setForm({ ...form, zone: e.target.value })
                }
                placeholder="Ej. Davis"
              />
            </label>

            <label>
              Estado

              <select
                value={form.status}
                onChange={e =>
                  setForm({ ...form, status: e.target.value })
                }
              >
                <option value="operational">
                  Operativo
                </option>

                <option value="damaged">
                  Revisión necesaria
                </option>

                <option value="out_of_service">
                  Fuera de servicio
                </option>
              </select>
            </label>

            <label>
              Observaciones

              <textarea
                value={form.notes}
                onChange={e =>
                  setForm({ ...form, notes: e.target.value })
                }
              />
            </label>

            <button className="add full" disabled={busy}>
              {busy ? 'Guardando…' : 'Guardar hidrante'}
            </button>
          </form>
        </div>
      )}

      {/* MODAL ADMINISTRACIÓN */}
      {adminOpen && (
        <div className="modal-back">
          <form className="modal" onSubmit={login}>
            <button
              type="button"
              className="x"
              onClick={() => setAdminOpen(false)}
            >
              ×
            </button>

            <h2>ACCESO DE ADMINISTRACIÓN</h2>

            <p className="muted">
              Inicia sesión con una cuenta autorizada por SAFD.
            </p>

            <label>
              Correo electrónico

              <input
                type="email"
                autoComplete="username"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
              />
            </label>

            <label>
              Contraseña

              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
              />
            </label>

            <button className="add full" disabled={busy}>
              {busy ? 'Accediendo…' : 'Iniciar sesión'}
            </button>
          </form>
        </div>
      )}

      {/* NOTIFICACIONES */}
      {notice && (
        <button className="toast" onClick={() => setNotice('')}>
          {notice}　×
        </button>
      )}

      {/* PIE DE PÁGINA */}
      <footer>
        SAFD HYDRANT MAP
        <span>COMMUNITY RESOURCE · SAN ANDREAS</span>
      </footer>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
