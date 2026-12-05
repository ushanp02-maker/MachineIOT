package io.machineiot;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseToken;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class IdentityTest {
    @AfterEach
    void clearContext() { SecurityContextHolder.clearContext(); }

    @Test
    void verifiedTokenBecomesRequestPrincipal() throws Exception {
        FirebaseAuth firebase = mock(FirebaseAuth.class);
        FirebaseToken token = mock(FirebaseToken.class);
        when(token.isEmailVerified()).thenReturn(true);
        when(firebase.verifyIdToken("verified", true)).thenReturn(token);
        var request = new MockHttpServletRequest("GET", "/api/machines");
        request.addHeader("Authorization", "Bearer verified");
        var response = new MockHttpServletResponse();
        new Identity(firebase).doFilter(request, response, (input, output) ->
                assertSame(token, SecurityContextHolder.getContext().getAuthentication().getPrincipal()));
        assertEquals(200, response.getStatus());
    }

    @Test
    void unverifiedEmailIsRejectedBeforeController() throws Exception {
        FirebaseAuth firebase = mock(FirebaseAuth.class);
        when(firebase.verifyIdToken("unverified", true)).thenReturn(mock(FirebaseToken.class));
        var request = new MockHttpServletRequest("GET", "/api/machines");
        request.addHeader("Authorization", "Bearer unverified");
        var response = new MockHttpServletResponse();
        new Identity(firebase).doFilter(request, response, (input, output) -> fail("controller must not execute"));
        assertEquals(403, response.getStatus());
    }

    @Test
    void deviceCredentialsNeverGoToFirebaseAuth() throws Exception {
        FirebaseAuth firebase = mock(FirebaseAuth.class);
        var request = new MockHttpServletRequest("POST", "/api/iot/telemetry");
        request.addHeader("Authorization", "Bearer hardware");
        new Identity(firebase).doFilter(request, new MockHttpServletResponse(), (input, output) ->
                assertNull(SecurityContextHolder.getContext().getAuthentication()));
        verifyNoInteractions(firebase);
    }
}
