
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

// CONFIGURACIÓN MAPA GTA V
const bounds = [[0, 0], [8192, 8192]];
const TILE_URL = 'https://viruxe.github.io/gtav-map-tiles';

const GTA_CRS = L.extend({}, L.CRS.Simple, {
  transformation: new L.Transformation(1 / 32, 0, 1 / 32, 0)
});

// RANGOS OFICIALES SAFD
const RANKS = [
  'Bombero',
  'Bombero paramédico',
  'Bombero Senior',
  'Bombero Especialista',
  'Ingeniero',
  'Sargento',
  'Teniente',
  'Capitán',
  'Jefe de Batallón',
  'Jefe de Distrito'
];

// COLORES DE IDENTIFICACIÓN POR RANGO
const RANK_COLORS = {
  'Bombero': '#64748b',
  'Bombero paramédico': '#0891b2',
  'Bombero Senior': '#2563eb',
  'Bombero Especialista': '#0d9488',
  'Ingeniero': '#ca8a04',
  'Sargento': '#ea580c',
  'Teniente': '#dc2626',
  'Capitán': '#be185d',
  'Jefe de Batallón': '#7c3aed',
  'Jefe de Distrito': '#6d28d9'
};

const STATUS = {
  operational: 'Operativo',
  damaged: 'Revisión necesaria',
  out_of_service: 'Fuera de servicio'
};

const STATUS_COLORS = {
  operational: '#22c55e',
  damaged: '#eab308',
  out_of_service: '#ef4444'
};

const getStatusColor = status =>
  STATUS_COLORS[status] || STATUS_COLORS.operational;

const createHydrantIcon = color => L.divIcon({
  className: 'hydrant-pin',
  html: `<span style="
    background-color:${color};
    color:white;
    width:28px;
    height:28px;
    display:flex;
    align-items:center;
    justify-content:center;
    border-radius:50%;
    border:2px solid white;
    box-shadow:0 1px 5px rgba(0,0,0,.6);
    font-size:17px;
  ">✚</span>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16]
});

const ICONS = Object.fromEntries(
  Object.entries(STATUS_COLORS).map(([status, color]) => [
    status,
    createHydrantIcon(color)
  ])
);

const getHydrantIcon = status =>
  ICONS[status] || ICONS.operational;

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
  const [busy, setBusy] = useState(false);

  // AUTENTICACIÓN
  const [session, setSession] = useState(null);
  const [admin, setAdmin] = useState(false);
  const [member, setMember] = useState(null);
  const [authReady, setAuthReady] = useState(false);

  const [loginOpen, setLoginOpen] = useState(false);
  const [loginName, setLoginName] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // GESTIÓN DE USUARIOS
  const [membersOpen, setMembersOpen] = useState(false);
  const [membersList, setMembersList] = useState([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState('');
  const [memberDrafts, setMemberDrafts] = useState({});
  const [savingMemberId, setSavingMemberId] = useState(null);
  const [newMember, setNewMember] = useState({
    full_name: '',
    password: '',
    rank: 'Bombero'
  });

  // HISTORIAL PRIVADO DE HIDRANTES
  const [historyHydrant, setHistoryHydrant] = useState(null);
  const [historyRows, setHistoryRows] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

  // CONTRASEÑA
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');

  const configured = Boolean(db);
  const canEdit = Boolean(
    session && (admin || (member && member.active))
  );
  const canViewHistory = Boolean(session && authReady && canEdit);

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

  // COMPROBAR PERMISOS
  async function refreshPermissions(currentSession) {
    if (!db || !currentSession?.user) {
      setAdmin(false);
      setMember(null);
      setAuthReady(true);
      return;
    }

    const userId = currentSession.user.id;

    const [adminResult, memberResult] = await Promise.all([
      db.rpc('is_hydrant_admin'),
      db.from('hydrant_members')
        .select('full_name, rank, active')
        .eq('user_id', userId)
        .maybeSingle()
    ]);

    setAdmin(
      !adminResult.error && adminResult.data === true
    );

    setMember(
      !memberResult.error ? memberResult.data : null
    );

    setAuthReady(true);
  }

  // INICIALIZACIÓN
  useEffect(() => {
    if (!db) {
      setAuthReady(true);
      return;
    }

    load();

    db.auth.getSession().then(({ data }) => {
      setSession(data.session);
      refreshPermissions(data.session);
    });

    const { data: authListener } =
      db.auth.onAuthStateChange((_event, currentSession) => {
        setSession(currentSession);

        // Evitar consultas Supabase dentro del callback de Auth
        setTimeout(() => {
          refreshPermissions(currentSession);
        }, 0);
      });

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

  useEffect(() => {
    if (!canEdit) {
      setAdding(false);
      setPicked(null);
    }
  }, [canEdit]);

  useEffect(() => {
    if (!canViewHistory) {
      setHistoryHydrant(null);
      setHistoryRows([]);
      setHistoryError('');
    }
  }, [canViewHistory]);

  // FILTRAR HIDRANTES
  const visible = useMemo(() =>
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

    if (!db || !canEdit || !picked || busy) return;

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

  // INICIO DE SESIÓN
  async function login(e) {
    e.preventDefault();

    if (!db || busy) return;

    setBusy(true);

    try {
      const username = loginName.trim().replace(/\s+/g, ' ');

      // Compatibilidad con la cuenta administrativa existente,
      // que utiliza correo electrónico.
      if (username.includes('@')) {
        const { error } = await db.auth.signInWithPassword({
          email: username,
          password: loginPassword
        });

        if (error) throw error;
      } else {
        const response = await fetch(
          `${url}/functions/v1/login-safd-member`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              apikey: key
            },
            body: JSON.stringify({
              full_name: username,
              password: loginPassword
            })
          }
        );

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(
            result.error || 'No se pudo iniciar sesión'
          );
        }

        const { error } = await db.auth.setSession({
          access_token: result.access_token,
          refresh_token: result.refresh_token
        });

        if (error) throw error;
      }

      const { data } = await db.auth.getSession();

      setSession(data.session);
      await refreshPermissions(data.session);

      setLoginPassword('');
      setLoginOpen(false);
      setNotice('Sesión iniciada correctamente.');
    } catch (error) {
      setNotice(error.message || 'Error al iniciar sesión.');
    } finally {
      setBusy(false);
    }
  }

  // CERRAR SESIÓN
  async function logout() {
    if (!db) return;

    const { error } = await db.auth.signOut();

    if (error) {
      setNotice(error.message);
      return;
    }

    setSession(null);
    setAdmin(false);
    setMember(null);
    setAdding(false);
    setPicked(null);
    setMembersOpen(false);
    setMembersList([]);
    setMembersError('');
    setMemberDrafts({});

    setNotice('Sesión cerrada correctamente.');
  }

  // CONSULTAR LISTADO DE MIEMBROS (SOLO ADMINISTRADORES)
  async function loadMembers() {
    if (!db || !admin) return;

    setMembersLoading(true);
    setMembersError('');

    try {
      const { data: sessionData } = await db.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Debes iniciar sesión de nuevo.');

      const response = await fetch(`${url}/functions/v1/list-safd-members`, {
        method: 'GET',
        headers: {
          apikey: key,
          Authorization: `Bearer ${token}`
        }
      });

      const result = await response.json();
      if (!response.ok || !result.success || !Array.isArray(result.members)) {
        throw new Error(result.error || 'No se pudo cargar el personal SAFD.');
      }

      setMembersList(result.members);
      setMemberDrafts(Object.fromEntries(result.members.map(person => [
        person.user_id, { rank: person.rank, active: person.active }
      ])));
    } catch (error) {
      setMembersError(error.message || 'Error al consultar los miembros.');
    } finally {
      setMembersLoading(false);
    }
  }

  function openMembers() {
    setMembersOpen(true);
    loadMembers();
  }

  // GUARDAR RANGO O ESTADO DE UN MIEMBRO
  async function saveMember(person) {
    if (!db || !admin || savingMemberId || busy) return;
    if (person.user_id === session?.user?.id) {
      setNotice('No puedes modificar tu propia cuenta.');
      return;
    }

    const draft = memberDrafts[person.user_id];
    if (!draft) return;
    if (draft.rank === person.rank && draft.active === person.active) return;

    if (!window.confirm(`¿Guardar los cambios de ${person.full_name}?`)) return;

    setSavingMemberId(person.user_id);
    try {
      const { data: sessionData } = await db.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Debes iniciar sesión de nuevo.');

      const response = await fetch(`${url}/functions/v1/update-safd-member`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: key,
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          user_id: person.user_id,
          rank: draft.rank,
          active: draft.active
        })
      });

      const result = await response.json();
      if (!response.ok || !result.success || !result.member) {
        throw new Error(result.error || 'No se pudo actualizar el miembro.');
      }

      setMembersList(previous => previous.map(item =>
        item.user_id === person.user_id ? result.member : item
      ));
      setMemberDrafts(previous => ({
        ...previous,
        [person.user_id]: {
          rank: result.member.rank,
          active: result.member.active
        }
      }));
      setNotice(`Cambios guardados para ${person.full_name}.`);
    } catch (error) {
      setNotice(error.message || 'Error al actualizar el miembro.');
    } finally {
      setSavingMemberId(null);
    }
  }

  // CREAR MIEMBRO SAFD
  async function createMember(e) {
    e.preventDefault();

    if (!db || !admin || busy) return;

    setBusy(true);

    try {
      const { data: sessionData } =
        await db.auth.getSession();

      const token = sessionData.session?.access_token;

      if (!token) {
        throw new Error('Debes iniciar sesión de nuevo.');
      }

      const response = await fetch(
        `${url}/functions/v1/create-safd-member`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: key,
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(newMember)
        }
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error || 'No se pudo crear el miembro'
        );
      }

      setNotice(
        `Miembro ${result.full_name} creado correctamente.`
      );

      setNewMember({
        full_name: '',
        password: '',
        rank: 'Bombero'
      });

      await loadMembers();
      setMembersOpen(false);
    } catch (error) {
      setNotice(error.message || 'Error creando miembro.');
    } finally {
      setBusy(false);
    }
  }

  // CAMBIAR CONTRASEÑA
  async function changePassword(e) {
    e.preventDefault();

    if (!db || !session || busy) return;

    if (newPassword.length < 12) {
      setNotice('La contraseña debe tener al menos 12 caracteres.');
      return;
    }

    setBusy(true);

    const { error } = await db.auth.updateUser({
      password: newPassword
    });

    setBusy(false);

    if (error) {
      setNotice(`No se pudo cambiar la contraseña: ${error.message}`);
      return;
    }

    setNewPassword('');
    setPasswordOpen(false);
    setNotice('Contraseña actualizada correctamente.');
  }

  // CONSULTAR HISTORIAL DE UN HIDRANTE
  async function openHydrantHistory(hydrant) {
    if (!db || !canViewHistory) return;

    setHistoryHydrant(hydrant);
    setHistoryRows([]);
    setHistoryError('');
    setHistoryLoading(true);

    try {
      const { data, error } = await db
        .from('hydrant_activity')
        .select('id, action, old_status, new_status, user_name, created_at')
        .eq('hydrant_id', hydrant.id)
        .order('created_at', { ascending: false })
        .limit(100);

      if (error) throw error;
      setHistoryRows(data || []);
    } catch (error) {
      setHistoryError(error.message || 'No se pudo consultar el historial.');
    } finally {
      setHistoryLoading(false);
    }
  }

  // ELIMINAR HIDRANTE
  async function remove(id) {
    if (!db || !admin || !session) return;

    if (!window.confirm('¿Eliminar este hidrante?')) return;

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

  // MODIFICAR ESTADO
  async function changeStatus(id, status) {
    if (!db || !canEdit) return;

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
          <img
            src="/safd-logo.webp"
            alt="Escudo del San Andreas Fire Department"
            style={{
              width: 54,
              height: 62,
              objectFit: 'contain',
              flexShrink: 0,
              display: 'block'
            }}
          />

          <div>
            <h1>
              SAFD - <span>MAPA DE HIDRANTES</span>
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

          {session && authReady ? (
            <>
              <button
                className="admin-btn"
                onClick={() => setPasswordOpen(true)}
              >
                CAMBIAR CONTRASEÑA
              </button>

              {admin && (
                <button
                  className="admin-btn"
                  onClick={openMembers}
                >
                  GESTIONAR MIEMBROS
                </button>
              )}

              <button
                className="admin-btn"
                onClick={logout}
              >
                CERRAR SESIÓN
              </button>
            </>
          ) : (
            <button
              className="admin-btn"
              onClick={() => setLoginOpen(true)}
            >
              INICIAR SESIÓN
            </button>
          )}
        </div>
      </header>

      {/* BARRA DE HERRAMIENTAS */}
      <section className="toolbar">
        <div style={{
          display: 'flex', alignItems: 'center', flexWrap: 'wrap',
          gap: '10px 24px', minWidth: 0
        }}>
          <div style={{ display: 'grid', gap: 3, flexShrink: 0 }}>
            <b>MAPA OPERATIVO</b>
            <small>LOS SANTOS & BLAINE COUNTY</small>
          </div>

          {session && authReady && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '7px 12px',
              background: '#17242e', border: '1px solid #334653',
              borderRadius: 10, maxWidth: '100%', boxSizing: 'border-box', minHeight: 48
            }}>
              <div aria-hidden="true" style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                width: 34, height: 34, flexShrink: 0,
                borderRadius: 9, background: '#263846',
                color: '#e2e8f0', fontSize: 19
              }}>✚</div>
              <div style={{ minWidth: 0, display: 'grid', gap: 3 }}>
                <div style={{
                  fontSize: 16, lineHeight: 1.2, fontWeight: 700,
                  color: '#fff', overflowWrap: 'anywhere'
                }}>
                  {member?.full_name || (admin ? 'Administrador principal' : 'Usuario SAFD')}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <span style={{
                    display: 'inline-block', padding: '3px 7px',
                    borderRadius: 5, background: RANK_COLORS[member?.rank] || '#475569',
                    color: '#fff', fontSize: 10, fontWeight: 700,
                    letterSpacing: '.045em', lineHeight: 1.2
                  }}>
                    {(member?.rank || 'ADMINISTRADOR PRINCIPAL').toUpperCase()}
                  </span>
                  {admin && member && (
                    <span style={{ fontSize: 12, color: '#c4b5fd' }}>Administrador</span>
                  )}
                  {member?.active && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5,
                      color: '#a6b5c3', fontSize: 12 }}>
                      <span aria-hidden="true" style={{ color: '#22c55e' }}>●</span>
                      Cuenta activa
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        <input
          value={filter}
          onChange={e => setFilter(e.target.value)}
          placeholder="Buscar por ID, zona o estado…"
        />

        {canEdit && authReady && (
          <button
            className={adding ? 'cancel' : 'add'}
            onClick={() => {
              setAdding(!adding);
              setPicked(null);
            }}
          >
            {adding ? 'Cancelar' : '＋ Añadir hidrante'}
          </button>
        )}
      </section>

      {adding && canEdit && (
        <div className="instruction">
          Haz clic en el mapa para señalar la ubicación del hidrante.
          Después completa su ficha.
        </div>
      )}

      {/* MAPA E INVENTARIO */}
      <main>
        <div className="map-wrap">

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

          <MapContainer
            crs={GTA_CRS}
            bounds={bounds}
            minZoom={0}
            maxZoom={7}
            zoom={0}
            maxBounds={bounds}
            maxBoundsViscosity={0.8}
            scrollWheelZoom={true}
          >
            <TileLayer
              key={mapStyle}
              url={`${TILE_URL}/${mapStyle}/{z}/{x}-{y}.webp`}
              minZoom={0}
              maxZoom={7}
              maxNativeZoom={5}
              noWrap={true}
              bounds={bounds}
            />

            <ClickCapture
              enabled={adding && canEdit}
              onPick={setPicked}
            />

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
                  Estado: {STATUS[x.status] || x.status}
                  <br />
                  {x.notes}
                  <br />

                  {canEdit && (
                    <label>
                      Modificar estado

                      <select
                        value={x.status}
                        onChange={e =>
                          changeStatus(x.id, e.target.value)
                        }
                      >
                        {Object.entries(STATUS).map(
                          ([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          )
                        )}
                      </select>
                    </label>
                  )}

                  {canViewHistory && (
                    <button type="button" onClick={() => openHydrantHistory(x)}>
                      Ver historial
                    </button>
                  )}

                  {admin && (
                    <button onClick={() => remove(x.id)}>
                      Eliminar registro
                    </button>
                  )}
                </Popup>
              </Marker>
            ))}
          </MapContainer>

          {!configured && (
            <div className="setup-note">
              MAPA EN MODO PREPARACIÓN
              <span>
                Configura las variables de Supabase.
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
                    {STATUS[x.status] || 'Estado desconocido'}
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

          <div className="legend">
            <b>ESTADO</b>
            <p><i className="green" /> Operativo</p>
            <p><i className="yellow" /> Revisión necesaria</p>
            <p><i className="red" /> Fuera de servicio</p>
          </div>
        </aside>
      </main>

      {/* MODAL HISTORIAL DEL HIDRANTE (SOLO PERSONAL SAFD) */}
      {historyHydrant && canViewHistory && (
        <div className="modal-back" onClick={() => setHistoryHydrant(null)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Historial del hidrante ${historyHydrant.code || ''}`}
            onClick={e => e.stopPropagation()}
            style={{ maxWidth: 620, width: 'min(94vw, 620px)', maxHeight: '85vh', overflowY: 'auto' }}
          >
            <button
              type="button"
              className="x"
              onClick={() => setHistoryHydrant(null)}
              aria-label="Cerrar historial"
            >
              ×
            </button>

            <h2>HISTORIAL DEL HIDRANTE</h2>
            <p className="muted">
              {historyHydrant.code || 'Hidrante'} · {historyHydrant.zone || 'Zona sin especificar'}
            </p>

            {historyLoading && <p className="muted">Cargando historial…</p>}
            {historyError && <p role="alert" style={{ color: '#ef4444' }}>{historyError}</p>}
            {!historyLoading && !historyError && historyRows.length === 0 && (
              <p className="muted">Todavía no hay actividad registrada para este hidrante.</p>
            )}

            <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
              {historyRows.map(entry => {
                const actionLabel = entry.action === 'created'
                  ? 'Hidrante registrado'
                  : entry.action === 'deleted'
                    ? 'Hidrante eliminado'
                    : 'Hidrante modificado';
                const oldLabel = STATUS[entry.old_status] || entry.old_status;
                const newLabel = STATUS[entry.new_status] || entry.new_status;
                const date = entry.created_at
                  ? new Date(entry.created_at).toLocaleString('es-ES', {
                      dateStyle: 'medium', timeStyle: 'short'
                    })
                  : 'Fecha desconocida';

                return (
                  <div key={entry.id} style={{ border: '1px solid #7775', borderRadius: 8, padding: 12 }}>
                    <div style={{ fontWeight: 600 }}>{actionLabel}</div>
                    {entry.action === 'updated' && oldLabel !== newLabel && (
                      <div style={{ marginTop: 6 }}>
                        {oldLabel || 'Sin estado'} → {newLabel || 'Sin estado'}
                      </div>
                    )}
                    {entry.action === 'created' && newLabel && (
                      <div style={{ marginTop: 6 }}>Estado inicial: {newLabel}</div>
                    )}
                    {entry.action === 'deleted' && oldLabel && (
                      <div style={{ marginTop: 6 }}>Último estado: {oldLabel}</div>
                    )}
                    <small className="muted" style={{ display: 'block', marginTop: 8 }}>
                      {entry.user_name || 'Usuario no identificado'} · {date}
                    </small>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* MODAL NUEVO HIDRANTE */}
      {picked && adding && canEdit && (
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
                {Object.entries(STATUS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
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

      {/* MODAL INICIO DE SESIÓN */}
      {loginOpen && (
        <div className="modal-back">
          <form className="modal" onSubmit={login}>
            <button
              type="button"
              className="x"
              onClick={() => setLoginOpen(false)}
            >
              ×
            </button>

            <h2>ACCESO SAFD</h2>

            <p className="muted">
              Acceso exclusivo para personal autorizado.
            </p>

            <label>
              Nombre completo
              <input
                value={loginName}
                onChange={e => setLoginName(e.target.value)}
                placeholder="Ej. John Smith"
                autoComplete="username"
                required
              />
            </label>

            <label>
              Contraseña
              <input
                type="password"
                value={loginPassword}
                onChange={e => setLoginPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </label>

            <button className="add full" disabled={busy}>
              {busy ? 'Accediendo…' : 'Iniciar sesión'}
            </button>

            <p className="muted">
              La cuenta de administrador existente puede seguir
              accediendo con su correo electrónico.
            </p>
          </form>
        </div>
      )}

      {/* MODAL GESTIÓN DE MIEMBROS */}
      {membersOpen && admin && (
        <div className="modal-back">
          <div className="modal" style={{ maxWidth: 620, width: 'min(94vw, 620px)', maxHeight: '90vh', overflowY: 'auto' }}>
            <button
              type="button"
              className="x"
              onClick={() => setMembersOpen(false)}
            >
              ×
            </button>

            <h2>GESTIÓN DE MIEMBROS SAFD</h2>
            <p className="muted">Personal registrado en el departamento.</p>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 12 }}>
              <span>Miembros: {membersList.length}</span>
              <button type="button" className="admin-btn" onClick={loadMembers} disabled={membersLoading}>
                {membersLoading ? 'Cargando…' : 'Actualizar lista'}
              </button>
            </div>

            {membersError && <p role="alert" style={{ color: '#ef4444' }}>{membersError}</p>}
            {membersLoading && <p className="muted">Consultando miembros…</p>}

            {!membersLoading && !membersError && membersList.length === 0 && (
              <p className="muted">No hay miembros registrados.</p>
            )}

            <div style={{ display: 'grid', gap: 8, marginBottom: 24 }}>
              {membersList.map(person => {
                const draft = memberDrafts[person.user_id] || {
                  rank: person.rank,
                  active: person.active
                };
                const isSelf = person.user_id === session?.user?.id;
                const changed = draft.rank !== person.rank || draft.active !== person.active;
                const saving = savingMemberId === person.user_id;
                return (
                  <div key={person.user_id} style={{ border: '1px solid #7775', borderRadius: 8, padding: 12, display: 'grid', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
                      <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                        {person.full_name}{isSelf ? ' (tu cuenta)' : ''}
                      </div>
                      <span style={{ color: person.active ? '#22c55e' : '#ef4444', whiteSpace: 'nowrap', fontSize: 13 }}>
                        {person.active ? '● Activo' : '● Inactivo'}
                      </span>
                    </div>
                    <label style={{ display: 'grid', gap: 5 }}>
                      Rango
                      <select
                        value={draft.rank}
                        disabled={isSelf || Boolean(savingMemberId) || membersLoading}
                        onChange={e => setMemberDrafts(previous => ({
                          ...previous,
                          [person.user_id]: { ...draft, rank: e.target.value }
                        }))}
                      >
                        {RANKS.map(rank => <option key={rank} value={rank}>{rank}</option>)}
                      </select>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={draft.active}
                        disabled={isSelf || Boolean(savingMemberId) || membersLoading}
                        onChange={e => setMemberDrafts(previous => ({
                          ...previous,
                          [person.user_id]: { ...draft, active: e.target.checked }
                        }))}
                        style={{ width: 'auto', margin: 0 }}
                      />
                      Cuenta activa
                    </label>
                    {!isSelf && (
                      <button
                        type="button"
                        className="admin-btn"
                        disabled={!changed || Boolean(savingMemberId) || membersLoading || busy}
                        onClick={() => saveMember(person)}
                      >
                        {saving ? 'Guardando…' : 'Guardar cambios'}
                      </button>
                    )}
                    {isSelf && <small className="muted">No puedes modificar tu propia cuenta.</small>}
                  </div>
                );
              })}
            </div>

            <form onSubmit={createMember}>
              <h2>CREAR NUEVO MIEMBRO</h2>
              <label>
                Nombre completo
                <input
                  required
                  value={newMember.full_name}
                  onChange={e => setNewMember({ ...newMember, full_name: e.target.value })}
                  placeholder="Ej. John Smith"
                />
              </label>

              <label>
                Rango
                <select
                  value={newMember.rank}
                  onChange={e => setNewMember({ ...newMember, rank: e.target.value })}
                >
                  {RANKS.map(rank => <option key={rank} value={rank}>{rank}</option>)}
                </select>
              </label>

              <label>
                Contraseña inicial
                <input
                  type="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                  value={newMember.password}
                  onChange={e => setNewMember({ ...newMember, password: e.target.value })}
                  placeholder="Mínimo 12 caracteres"
                />
              </label>

              <button className="add full" disabled={busy}>
                {busy ? 'Creando…' : 'Crear miembro SAFD'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CAMBIAR CONTRASEÑA */}
      {passwordOpen && session && (
        <div className="modal-back">
          <form className="modal" onSubmit={changePassword}>
            <button
              type="button"
              className="x"
              onClick={() => setPasswordOpen(false)}
            >
              ×
            </button>

            <h2>CAMBIAR CONTRASEÑA</h2>

            <p className="muted">
              Introduce tu nueva contraseña.
            </p>

            <label>
              Nueva contraseña
              <input
                type="password"
                required
                minLength={12}
                autoComplete="new-password"
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
              />
            </label>

            <button className="add full" disabled={busy}>
              {busy ? 'Actualizando…' : 'Guardar contraseña'}
            </button>
          </form>
        </div>
      )}

      {/* NOTIFICACIONES */}
      {notice && (
        <button
          className="toast"
          onClick={() => setNotice('')}
        >
          {notice}　×
        </button>
      )}

      <footer>
        SAFD HYDRANT MAP
        <span>COMMUNITY RESOURCE · SAN ANDREAS</span>
      </footer>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);