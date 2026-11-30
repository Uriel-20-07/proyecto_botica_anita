package com.example.demo.repositories;

import java.util.Collection;
import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import com.example.demo.models.RutaDespacho;

@Repository
public interface RutaDespachoRepository extends JpaRepository<RutaDespacho, Integer> {

    List<RutaDespacho> findByEstadoInOrderByIdRutaDesc(Collection<String> estados);
}
