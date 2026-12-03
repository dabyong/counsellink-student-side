import { Injectable } from '@angular/core';
import { CanActivate, CanActivateChild, ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { GlobalService } from '../global.service';

@Injectable({ providedIn: 'root' })
export class AuthGuardGuard implements CanActivate, CanActivateChild {
  constructor(public global: GlobalService, private router: Router) {}

  canActivate(route: ActivatedRouteSnapshot, state: RouterStateSnapshot): Observable<boolean | UrlTree> | UrlTree {
    const token = this.global.getSession();
    if (!token || this.global.getTokenStatus()) {
      this.global.clearStudentSession();
      return this.router.parseUrl('/login');
    }
    // Refresh/deep links must use a server-verified student identity, never a stored ID or JWT subject.
    if (this.global.requestid() && this.global.loading) { return of(true); }
    return this.global.loadStudentSession(token).pipe(
      map(() => true),
      catchError(() => {
        this.global.clearStudentSession();
        return of(this.router.parseUrl('/login'));
      })
    );
  }

  canActivateChild(route: ActivatedRouteSnapshot, state: RouterStateSnapshot): boolean | UrlTree {
    if (!this.global.getSession() || this.global.getTokenStatus()) {
      this.global.expireStudentSession();
      return this.router.parseUrl('/login');
    }
    const path = route.routeConfig && route.routeConfig.path;
    if (path === 'personal-data' || path === 'personal-data-emp' || path === 'hs-enrollment') {
      this.global.swalAlert('Unavailable', 'This university module is outside synthetic staging.', 'info');
      return false;
    }
    return true;
  }
}
