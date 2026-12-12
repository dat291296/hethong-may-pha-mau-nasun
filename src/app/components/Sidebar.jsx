import { useAppSettings } from '../../shared/components/AppSettings.jsx';
import React, { useState, useEffect, useRef } from 'react';
import {
  LayoutDashboard,
  Building2,
  Cpu,
  ArrowLeftRight,
  CalendarClock,
  FileText,
  FileClock,
  Wrench,
  X,
  UserCheck,
  History,
  LogOut,
  BookOpen,
  MapPin,
  ChevronDown,
  ChevronRight,
  Settings
} from 'lucide-react';

import { useAuth } from '../../shared/context/AuthContext.jsx';
import { confirmAction } from '../../shared/utils/confirmDialog.js';

export default function Sidebar({ activeTab, setActiveTab, maintenanceCount, pendingRepairCount, isOpen, onClose }) {
  const { role, signOut, isDevMode } = useAuth();
  const appSettings = useAppSettings();
  const sidebarRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const query = matchMedia('(max-width: 768px), (orientation: landscape) and (max-height: 600px) and (max-width: 1024px)');
    const sidebar = sidebarRef.current;
    const previousFocus = document.activeElement;
    const update = () => {
      sidebar.inert = query.matches && !isOpen;
      if (query.matches && isOpen) {
        sidebar.setAttribute('role', 'dialog');
        sidebar.setAttribute('aria-modal', 'true');
        sidebar.querySelector('.sidebar-close-btn')?.focus();
      } else {
        sidebar.removeAttribute('role');
        sidebar.removeAttribute('aria-modal');
      }
    };
    const onKey = event => {
      if (!query.matches || !isOpen) return;
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current?.(); }
      if (event.key !== 'Tab') return;
      const controls = [...sidebar.querySelectorAll('button:not(:disabled), a[href], [tabindex="0"]')].filter(element => element.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    update(); query.addEventListener('change', update); window.addEventListener('keydown', onKey);
    return () => {
      query.removeEventListener('change', update); window.removeEventListener('keydown', onKey);
      sidebar.inert = false;
      if (isOpen && query.matches && previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [isOpen]);

  const [expandedGroups, setExpandedGroups] = useState({});

  const menuGroups = [
    {
      id: 'partner_assets',
      label: 'Đối tác & thiết bị',
      icon: Building2,
      items: [
        { id: 'npp', label: 'Nhà phân phối (NPP)', icon: Building2 },
        { id: 'assets', label: 'Bộ máy & kho thiết bị', icon: Cpu },
        { id: 'workflows', label: 'Cấp phát / thu hồi', icon: ArrowLeftRight },
      ]
    },
    {
      id: 'tech_maint',
      label: 'Kỹ thuật & bảo trì',
      icon: Wrench,
      items: [
        { id: 'repairs', label: 'Xử lý & sửa chữa máy', icon: Wrench, badge: pendingRepairCount },
        { id: 'maintenance', label: 'Lịch bảo trì 1 năm', icon: CalendarClock, badge: maintenanceCount },
        { id: 'techHandbook', label: 'Sổ tay kỹ thuật (SOP)', icon: BookOpen, badgeText: 'SOPs' },
        { id: 'routeMap', label: 'Bản đồ tuyến đường', icon: MapPin, badgeText: 'GPS' },
      ]
    },
    {
      id: 'system_settings',
      label: 'Hệ thống & nhật ký',
      icon: FileText,
      items: [
        { id: 'auditLogs', label: 'Nhật ký tác nghiệp', icon: FileText },
        { id: 'syncLog', label: 'Lịch sử đồng bộ', icon: FileClock },
        ...(role === 'admin' ? [
          { id: 'users', label: 'Quản lý tài khoản', icon: UserCheck },
          { id: 'adminChanges', label: 'Lịch sử chỉnh sửa', icon: History }
        ] : [])
      ]
    }
  ];

  const toggleGroup = (groupId) => {
    setExpandedGroups(prev => ({
      ...prev,
      [groupId]: !prev[groupId]
    }));
  };

  const getGroupBadgeCount = (groupId) => {
    if (groupId === 'tech_maint') {
      return (pendingRepairCount || 0) + (maintenanceCount || 0);
    }
    return 0;
  };

  return (
    <aside ref={sidebarRef} id="nasun-sidebar" aria-label="Menu quản lý"
      className={`desktop-sidebar no-print ${isOpen ? 'mobile-open' : ''}`}
      style={{
        width: '270px',
        background: 'var(--bg-card)',
        borderRight: '1px solid var(--border-color)',
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
      }}
    >
      {/* Brand Logo */}
      <div style={{
        padding: '16px',
        borderBottom: '1px solid var(--border-color)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        background: 'rgba(30, 41, 59, 0.15)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <img
            src={appSettings.logo || "/nasun_logo.png?v=3"}
            alt={`${appSettings.company} Logo`}
            style={{
              width: '40px',
              height: '40px',
              objectFit: 'contain'
            }}
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <h2 style={{
              fontSize: '1rem',
              fontWeight: '900',
              color: 'var(--text-main)',
              letterSpacing: '-0.02em',
              lineHeight: 1.1,
              overflowWrap: 'anywhere',


            }}>
              {appSettings.company}
            </h2>
            <span style={{
              fontSize: '0.65rem',
              color: 'var(--accent-cyan)',
              fontWeight: '700',
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              opacity: 0.9
            }}>
              {appSettings.contact || "Hệ Thống Pha Màu"}
            </span>
          </div>
        </div>

        {isOpen && (
          <button
            onClick={onClose}
            className="sidebar-close-btn"
            aria-label="Đóng menu quản lý"
            style={{
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '6px',
              borderRadius: '50%',
              background: 'rgba(255,255,255,0.05)'
            }}
          >
            <X size={18} />
          </button>
        )}
      </div>

      {/* Custom styles for interactive animations */}
      <style>{`
        .sidebar-mobile-account { display: none; }
        .sidebar-menu-btn {
          transition: all 0.2s cubic-bezier(0.23, 1, 0.32, 1);
        }
        .sidebar-menu-btn:active {
          transform: scale(0.98);
        }
        .sidebar-settings-link {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 10px;
          min-height: 44px;
          padding: 10px 12px;
          border: 0;
          border-left: 3px solid transparent;
          border-radius: 8px;
          background: transparent;
          color: var(--text-muted);
          font: inherit;
          font-size: .875rem;
          cursor: pointer;
        }
        .sidebar-settings-link[aria-current="page"] {
          color: var(--accent-cyan);
          background: color-mix(in srgb, var(--accent-cyan) 12%, transparent);
          border-left-color: var(--accent-cyan);
          font-weight: 700;
        }
        .sidebar-menu-btn:hover {
          background: rgba(255, 255, 255, 0.04) !important;
          color: var(--accent-cyan) !important;
        }
        .sidebar-group-header {
          min-height: 44px;
          transition: all 0.2s cubic-bezier(0.23, 1, 0.32, 1);
        }
        .sidebar-group-header:active {
          transform: scale(0.98);
        }
        .sidebar-group-header:hover {
          background-color: rgba(255, 255, 255, 0.03) !important;
          color: var(--text-main) !important;
        }
        .sidebar-sub-item {
          transition: all 0.2s cubic-bezier(0.23, 1, 0.32, 1);
        }
        .sidebar-sub-item:active {
          transform: scale(0.98);
        }
        .sidebar-sub-item:hover {
          background: rgba(255, 255, 255, 0.04) !important;
          color: var(--text-main) !important;
        }
      `}</style>

      {/* Navigation Links */}
      <nav style={{ padding: '16px 12px', flex: 1, overflowY: 'auto' }}>
        {/* Dashboard Standalone Item */}
        <button
          onClick={() => {
            setActiveTab('technicianWork');
            if (onClose) onClose();
          }}
          className="sidebar-menu-btn" aria-current={activeTab === 'technicianWork' ? 'page' : undefined}
          style={{
            width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '10px 14px', marginBottom: '8px', borderRadius: '8px', border: 'none',
            background: activeTab === 'technicianWork' ? 'linear-gradient(90deg, rgba(16,185,129,0.18) 0%, rgba(6,182,212,0.05) 100%)' : 'transparent',
            color: activeTab === 'technicianWork' ? 'var(--accent-emerald)' : 'var(--text-muted)',
            fontWeight: activeTab === 'technicianWork' ? '700' : '500', fontSize: '0.875rem', cursor: 'pointer',
            borderLeft: activeTab === 'technicianWork' ? '3px solid var(--accent-emerald)' : '3px solid transparent'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}><Wrench size={18} color={activeTab === 'technicianWork' ? 'var(--accent-emerald)' : 'var(--text-muted)'} /><span>Việc hôm nay</span></div>
        </button>
        <button
          onClick={() => {
            setActiveTab('dashboard');
            if (onClose) onClose();
          }}
          className="sidebar-menu-btn" aria-current={activeTab === 'dashboard' ? 'page' : undefined}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 14px',
            marginBottom: '12px',
            borderRadius: '8px',
            border: 'none',
            background: activeTab === 'dashboard' ? 'linear-gradient(90deg, rgba(6,182,212,0.15) 0%, rgba(2,132,199,0.05) 100%)' : 'transparent',
            color: activeTab === 'dashboard' ? 'var(--accent-cyan)' : 'var(--text-muted)',
            fontWeight: activeTab === 'dashboard' ? '700' : '500',
            fontSize: '0.875rem',
            cursor: 'pointer',
            borderLeft: activeTab === 'dashboard' ? '3px solid var(--accent-cyan)' : '3px solid transparent'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <LayoutDashboard size={18} color={activeTab === 'dashboard' ? 'var(--accent-cyan)' : 'var(--text-muted)'} />
            <span>Tổng quan</span>
          </div>
        </button>

        {/* Collapsible Groups */}
        {menuGroups.map((group) => {
          const GroupIcon = group.icon;
          const isExpanded = !!expandedGroups[group.id];
          const hasActiveChild = group.items.some(item => item.id === activeTab);
          const badgeCount = getGroupBadgeCount(group.id);

          return (
            <div key={group.id} style={{ marginBottom: '6px' }}>
              {/* Group Header */}
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                className="sidebar-group-header"
                aria-expanded={isExpanded}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '10px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  background: 'transparent',
                  color: hasActiveChild ? 'var(--accent-cyan)' : 'var(--text-muted)',
                  fontWeight: hasActiveChild ? '700' : '500',
                  fontSize: '0.875rem',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <GroupIcon size={16} color={hasActiveChild ? 'var(--accent-cyan)' : 'var(--text-muted)'} />
                  <span>{group.label}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {/* Show summary badge if collapsed */}
                  {!isExpanded && badgeCount > 0 && (
                    <span className="badge badge-warning" style={{ fontSize: '0.65rem', padding: '1px 5px', height: '16px', display: 'flex', alignItems: 'center', borderRadius: '4px' }}>
                      {badgeCount}
                    </span>
                  )}
                  {isExpanded ? (
                    <ChevronDown size={14} color="var(--text-muted)" style={{ transition: 'transform 0.2s' }} />
                  ) : (
                    <ChevronRight size={14} color="var(--text-muted)" style={{ transition: 'transform 0.2s' }} />
                  )}
                </div>
              </button>

              {/* Sub-items list */}
              {isExpanded && (
                <div style={{
                  marginLeft: '20px',
                  borderLeft: '1px solid var(--border-color)',
                  paddingLeft: '4px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  marginTop: '4px',
                  marginBottom: '6px'
                }}>
                  {group.items.map((item) => {
                    const ChildIcon = item.icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => {
                          setActiveTab(item.id);
                          if (onClose) onClose();
                        }}
                        className="sidebar-sub-item"
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '8px 12px',
                          borderRadius: '6px',
                          border: 'none',
                          background: isActive ? 'linear-gradient(90deg, rgba(6,182,212,0.1) 0%, rgba(2,132,199,0.02) 100%)' : 'transparent',
                          color: isActive ? 'var(--accent-cyan)' : 'var(--text-muted)',
                          fontWeight: isActive ? '700' : '500',
                          fontSize: '0.85rem',
                          cursor: 'pointer',
                          borderLeft: isActive ? '2px solid var(--accent-cyan)' : '2px solid transparent',
                          marginLeft: '-1px' // Align precisely with vertical line
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <ChildIcon size={16} color={isActive ? 'var(--accent-cyan)' : 'var(--text-muted)'} />
                          <span>{item.label}</span>
                        </div>
                        {item.badge > 0 && (
                          <span className="badge badge-warning" style={{ fontSize: '0.65rem', padding: '1px 5px' }}>
                            {item.badge}
                          </span>
                        )}
                        {item.badgeText && (
                          <span className="badge badge-purple" style={{ fontSize: '0.6rem', padding: '1px 5px' }}>
                            {item.badgeText}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        <button
          type="button"
          className="sidebar-menu-btn sidebar-settings-link"
          aria-current={activeTab === 'appSettings' ? 'page' : undefined}
          onClick={() => { setActiveTab('appSettings'); onClose?.(); }}
        >
          <Settings size={18} aria-hidden="true" /> Cài đặt app
        </button>
        <button type="button" className="sidebar-mobile-account sidebar-menu-btn" aria-current={activeTab === 'profile' ? 'page' : undefined} onClick={() => { setActiveTab('profile'); onClose?.(); }}>
          <UserCheck size={20} aria-hidden="true" /> Tài khoản của tôi
        </button>
      </nav>

      {/* Logout button */}
      <div style={{ padding: '0 12px 12px 12px' }}>
        <button
          onClick={async () => {
            if (await confirmAction('Bạn có chắc chắn muốn đăng xuất khỏi hệ thống?', { confirmLabel: 'Đăng xuất' })) {
              signOut();
              if (onClose) onClose();
            }
          }}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '10px 14px',
            borderRadius: '8px',
            border: 'none',
            background: 'rgba(239, 68, 68, 0.08)',
            color: 'var(--accent-rose)',
            fontWeight: '600',
            fontSize: '0.875rem',
            cursor: 'pointer',
            transition: 'all 0.15s ease'
          }}
          className="sidebar-logout-btn"
        >
          <LogOut size={16} color="var(--accent-rose)" />
          <span>Đăng Xuất</span>
        </button>
      </div>

      {/* Footer Info */}
      <div style={{
        padding: '16px',
        borderTop: '1px solid var(--border-color)',
        background: 'var(--bg-tertiary)',
        fontSize: '0.775rem',
        color: 'var(--text-muted)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
          <span>{isDevMode ? 'Bản local' : 'NASUN'}</span>
          <span className="badge badge-success" style={{ padding: '2px 6px', fontSize: '0.65rem' }}>{isDevMode ? 'Dữ liệu mẫu' : 'PWA'}</span>
        </div>
        <div style={{ fontSize: '0.7rem', opacity: 0.7 }}>
          {isDevMode ? 'Không kết nối Supabase' : 'Mobile & Cloudflare Workers'}
        </div>
      </div>
    </aside>
  );
}

