import { useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { GluestackUIProvider } from '@/components/ui';
import { AuthProvider, useAuth } from './context/AuthContext';
import DashboardLayout from './components/DashboardLayout';
import CashFlowPage from './pages/CashFlowPage';
import FullTransactionsPage from './pages/FullTransactionsPage';
import ProfitMarginPage from './pages/ProfitMarginPage';
import LoginPage from './pages/LoginPage';

function AppRoutes() {
  const { isAuthenticated } = useAuth();
  const [selectedMonth, setSelectedMonth] = useState(() => new Date().getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState(() => new Date().getFullYear());

  const handleMonthChange = (m, y) => {
    setSelectedMonth(m);
    setSelectedYear(y);
  };

  if (!isAuthenticated) {
    return <LoginPage />;
  }

  return (
    <Routes>
      <Route
        element={
          <DashboardLayout
            selectedMonth={selectedMonth}
            selectedYear={selectedYear}
            onMonthChange={handleMonthChange}
          />
        }
      >
        <Route
          path="/"
          element={
            <CashFlowPage
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
            />
          }
        />
        {/* Fallback & other nav links redirect to dashboard */}
        <Route
          path="/transactions"
          element={
            <CashFlowPage
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
            />
          }
        />
        <Route
          path="/full-transactions"
          element={
            <FullTransactionsPage
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
            />
          }
        />
        <Route
          path="/profit-margin"
          element={
            <ProfitMarginPage
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <GluestackUIProvider colorMode="dark">
      <AuthProvider>
        <Router>
          <Toaster
            position="top-right"
            toastOptions={{
              style: {
                background: 'rgb(23 23 23)',
                color: 'rgb(250 250 250)',
                border: '1px solid rgb(46 46 46)',
                borderRadius: '0.75rem',
                fontSize: '0.875rem'
              }
            }}
          />
          <AppRoutes />
        </Router>
      </AuthProvider>
    </GluestackUIProvider>
  );
}
