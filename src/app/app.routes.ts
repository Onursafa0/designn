import { Routes } from '@angular/router';
import { RocketDesignerComponent } from './pages/rocket-designer/rocket-designer';

export const routes: Routes = [
  { path: '', component: RocketDesignerComponent },
  { path: 'rocket-designer', component: RocketDesignerComponent }
];
