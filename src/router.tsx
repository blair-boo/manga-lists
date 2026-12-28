import { createBrowserRouter, Navigate } from 'react-router-dom';
import { RootLayout } from './RootLayout';
import { ListaPrincipalPage } from './pages/ListaPrincipalPage';
import { DetalheObraPage } from './pages/DetalheObraPage';
import { CadastrarPage } from './pages/CadastrarPage';
import { AtualizacoesPage } from './pages/AtualizacoesPage';
import { ImportarComixPage } from './pages/ImportarComixPage';
import { ImportarNovelPage } from './pages/ImportarNovelPage';
import { SettingsPage } from './pages/SettingsPage';
import { TestesPage } from './pages/TestesPage';
import { GenerosTagsPage } from './pages/GenerosTagsPage';
import { SourcesPage } from './pages/SourcesPage';
import { ImagesPage } from './pages/ImagesPage';
import { FormatNovelPage } from './pages/FormatNovelPage';
import { BackupPage } from './pages/BackupPage';
import { ReaderPage } from './pages/ReaderPage';

export const router = createBrowserRouter(
  [
    {
      path: '/',
      element: <RootLayout />,
      children: [
        { index: true, element: <ListaPrincipalPage /> },
        { path: 'obra/:id', element: <DetalheObraPage /> },
        { path: 'cadastrar', element: <CadastrarPage /> },
        { path: 'reader', element: <ReaderPage /> },
        { path: 'importar', element: <ImportarComixPage /> },
        { path: 'importar-novel', element: <ImportarNovelPage /> },
        {
          path: 'settings',
          element: <SettingsPage />,
          children: [
            { index: true, element: <Navigate to="testes" replace /> },
            { path: 'testes', element: <TestesPage /> },
            { path: 'generos-tags', element: <GenerosTagsPage /> },
            { path: 'sources', element: <SourcesPage /> },
            { path: 'images', element: <ImagesPage /> },
            { path: 'novels', element: <FormatNovelPage /> },
            { path: 'backup', element: <BackupPage /> },
            // O Format antigo deu lugar ao Novels: link antigo continua funcionando.
            { path: 'format', element: <Navigate to="/settings/novels" replace /> },
          ],
        },
        // A aba Tests virou sub-aba de Settings — link antigo continua funcionando.
        { path: 'testes', element: <Navigate to="/settings/testes" replace /> },
        // Redirecionam as rotas antigas para a tela unificada de cadastro.
        { path: 'nova-obra', element: <Navigate to="/cadastrar" replace /> },
        { path: 'cadastro-rapido', element: <Navigate to="/cadastrar" replace /> },
        { path: 'atualizacoes', element: <AtualizacoesPage /> },
        { path: '*', element: <Navigate to="/" replace /> },
      ],
    },
  ],
  { basename: import.meta.env.BASE_URL }
);
